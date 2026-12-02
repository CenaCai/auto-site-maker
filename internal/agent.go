package internal

// Agent endpoints power the in-editor AI drawer.
//
// Design constraint: the agent must write to the SAME records the visual editor
// writes, so manual edits and AI edits stay on one model. We therefore reuse the
// importer's field writers (importPageSectionContentField) instead of inventing a
// parallel content path, and we merge patches into the existing content map so a
// partial update never wipes fields the agent did not touch.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

/* ------------------------------------------------------------------ */
/* provider config                                                     */
/* ------------------------------------------------------------------ */

type agentConfig struct {
	BaseURL string
	APIKey  string
	Model   string
}

func loadAgentConfig() agentConfig {
	base := os.Getenv("PRIMO_AGENT_BASE_URL")
	if base == "" {
		base = "https://api.deepseek.com/v1"
	}
	model := os.Getenv("PRIMO_AGENT_MODEL")
	if model == "" {
		model = "deepseek-chat"
	}
	key := os.Getenv("PRIMO_AGENT_API_KEY")
	if key == "" {
		key = os.Getenv("DEEPSEEK_API_KEY")
	}
	return agentConfig{BaseURL: strings.TrimRight(base, "/"), APIKey: key, Model: model}
}

/* ------------------------------------------------------------------ */
/* structure reading                                                   */
/* ------------------------------------------------------------------ */

func agentSymbolFields(app core.App, symbolId string) ([]*core.Record, error) {
	return app.FindRecordsByFilter("site_symbol_fields", "symbol = {:symbol}", "+index", 0, 0, dbx.Params{"symbol": symbolId})
}

// agentSectionContent returns the section's current field values as a plain map.
func agentSectionContent(app core.App, section *core.Record, fields []*core.Record) (map[string]interface{}, error) {
	entries, err := app.FindRecordsByFilter("page_section_entries", "section = {:section}", "", 0, 0, dbx.Params{"section": section.Id})
	if err != nil {
		return nil, err
	}

	fieldById := make(map[string]*core.Record)
	fieldsByParent := make(map[string][]*core.Record)
	for _, f := range fields {
		fieldById[f.Id] = f
		if parent := f.GetString("parent"); parent != "" {
			fieldsByParent[parent] = append(fieldsByParent[parent], f)
		}
	}

	entriesByParent := make(map[string][]*core.Record)
	for _, e := range entries {
		entriesByParent[e.GetString("parent")] = append(entriesByParent[e.GetString("parent")], e)
	}
	for parentId := range entriesByParent {
		list := entriesByParent[parentId]
		sort.Slice(list, func(i, j int) bool { return list[i].GetInt("index") < list[j].GetInt("index") })
	}

	om := buildSectionContent(entriesByParent[""], fieldById, fieldsByParent, entriesByParent)
	out := make(map[string]interface{}, len(om.keys))
	for _, k := range om.keys {
		out[k] = om.values[k]
	}
	return out, nil
}

// agentStructure is a compact, LLM-friendly view of the site.
func agentStructure(app core.App, siteId string) ([]map[string]interface{}, error) {
	pages, err := app.FindRecordsByFilter("pages", "site = {:site}", "+index", 0, 0, dbx.Params{"site": siteId})
	if err != nil {
		return nil, err
	}

	symbolNames := map[string]string{}
	symbols, _ := app.FindRecordsByFilter("site_symbols", "site = {:site}", "", 0, 0, dbx.Params{"site": siteId})
	for _, s := range symbols {
		// folder 是稳定标识（页面/区块都靠它引用），name 只是展示名
		symbolNames[s.Id] = recordFolder(s)
	}

	result := make([]map[string]interface{}, 0, len(pages))
	for _, page := range pages {
		sections, err := app.FindRecordsByFilter("page_sections", "page = {:page}", "+index", 0, 0, dbx.Params{"page": page.Id})
		if err != nil {
			return nil, err
		}
		items := make([]map[string]interface{}, 0, len(sections))
		for _, section := range sections {
			symbolId := section.GetString("symbol")
			fields, _ := agentSymbolFields(app, symbolId)
			content, _ := agentSectionContent(app, section, fields)
			items = append(items, map[string]interface{}{
				"section_id": section.Id,
				"block":      symbolNames[symbolId],
				"index":      section.GetInt("index"),
				"content":    content,
			})
		}
		result = append(result, map[string]interface{}{
			"page_id":  page.Id,
			"name":     page.GetString("name"),
			"slug":     page.GetString("slug"),
			"sections": items,
		})
	}
	return result, nil
}

/* ------------------------------------------------------------------ */
/* structure writing                                                   */
/* ------------------------------------------------------------------ */

// writeSectionContent replaces a section's entries with `content`, which must be
// the FULL merged map (not a patch).
func writeSectionContent(app core.App, section *core.Record, symbolId string, content map[string]interface{}) error {
	entriesColl, err := app.FindCollectionByNameOrId("page_section_entries")
	if err != nil {
		return err
	}
	fields, err := agentSymbolFields(app, symbolId)
	if err != nil {
		return err
	}
	fieldByKey, fieldsByParent := contentFieldScopes(fields)

	existing, _ := app.FindRecordsByFilter("page_section_entries", "section = {:section}", "", 0, 0, dbx.Params{"section": section.Id})
	for _, e := range existing {
		if err := app.Delete(e); err != nil {
			return err
		}
	}

	var warnings []ImportWarning
	for key, value := range content {
		field, ok := fieldByKey[key]
		if !ok {
			continue
		}
		if err := importPageSectionContentField(app, entriesColl, section.Id, field, value, "", 0, fieldsByParent, nil, &warnings, "agent", section.GetString("symbol"), key); err != nil {
			return err
		}
	}
	return nil
}

/* ------------------------------------------------------------------ */
/* tools                                                               */
/* ------------------------------------------------------------------ */

type agentToolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type agentMessage struct {
	Role       string          `json:"role"`
	Content    string          `json:"content"`
	ToolCalls  []agentToolCall `json:"tool_calls,omitempty"`
	ToolCallID string          `json:"tool_call_id,omitempty"`
}

func agentTools() []map[string]interface{} {
	obj := func(props map[string]interface{}, required ...string) map[string]interface{} {
		m := map[string]interface{}{
			"type":       "object",
			"properties": props,
		}
		// 空 required 必须整个省略：nil slice 会被序列化成 null，
		// 严格校验的接口（DeepSeek 等）会直接 400 拒绝该 schema。
		if len(required) > 0 {
			m["required"] = required
		}
		return m
	}
	str := map[string]interface{}{"type": "string"}
	anyObj := map[string]interface{}{"type": "object", "additionalProperties": true}

	return []map[string]interface{}{
		{"type": "function", "function": map[string]interface{}{
			"name":        "set_section_content",
			"description": "覆盖某个区块的字段值。只传要改的字段，未传的保持原值（服务端会与现有内容合并）。",
			"parameters":  obj(map[string]interface{}{"section_id": str, "content": anyObj}, "section_id", "content"),
		}},
		{"type": "function", "function": map[string]interface{}{
			"name":        "add_section",
			"description": "在页面中添加一个区块。block 用 list_structure 里出现的块名。",
			"parameters":  obj(map[string]interface{}{"page_id": str, "block": str, "content": anyObj, "index": map[string]interface{}{"type": "integer"}}, "page_id", "block"),
		}},
		{"type": "function", "function": map[string]interface{}{
			"name":        "remove_section",
			"description": "删除一个区块",
			"parameters":  obj(map[string]interface{}{"section_id": str}, "section_id"),
		}},
		{"type": "function", "function": map[string]interface{}{
			"name":        "list_structure",
			"description": "重新读取当前站点的页面与区块结构（改动后调用以确认结果）",
			"parameters":  obj(map[string]interface{}{}),
		}},
		{"type": "function", "function": map[string]interface{}{
			"name":        "finish",
			"description": "本次修改结束，给出简短总结",
			"parameters":  obj(map[string]interface{}{"summary": str}, "summary"),
		}},
	}
}

func agentSystemPrompt(structure interface{}) string {
	return fmt.Sprintf(`你是 Primo 编辑器内的建站助手。用户正在可视化编辑一个已经存在的站点，你通过工具直接修改它的区块字段。

规则：
1. 只改用户提到的内容。用户说"标题更克制"，就只改那个 headline，不要重写整页。
2. 文案必须具体、能直接上线。禁止占位符、禁止 lorem ipsum。
3. 用户使用什么语言，就用什么语言写文案。
4. 修改前先看清楚字段名（见下方结构）。字段名必须与结构中出现的完全一致。
5. 图片字段不要编造 URL，只使用用户提供的地址。
6. 一次回复内可以连续调用多个工具；全部完成后调用 finish。
7. 不要在正文里贴 JSON 或代码。

当前站点结构：
%s`, mustJSON(structure))
}

func mustJSON(v interface{}) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(b)
}

type agentResult struct {
	Content string
	Summary string
	Done    bool
	Changed bool
}

// runAgentTool executes one tool call against the live site records.
func runAgentTool(app core.App, siteId string, name string, args map[string]interface{}) (agentResult, error) {
	str := func(k string) string {
		if v, ok := args[k].(string); ok {
			return v
		}
		return ""
	}
	contentArg := func() map[string]interface{} {
		if v, ok := args["content"].(map[string]interface{}); ok {
			return v
		}
		return map[string]interface{}{}
	}

	switch name {
	case "list_structure":
		structure, err := agentStructure(app, siteId)
		if err != nil {
			return agentResult{}, err
		}
		return agentResult{Content: mustJSON(structure)}, nil

	case "set_section_content":
		sectionId := str("section_id")
		section, err := app.FindRecordById("page_sections", sectionId)
		if err != nil {
			return agentResult{}, fmt.Errorf("区块不存在: %s", sectionId)
		}
		page, err := app.FindRecordById("pages", section.GetString("page"))
		if err != nil || page.GetString("site") != siteId {
			return agentResult{}, fmt.Errorf("区块不属于当前站点")
		}
		symbolId := section.GetString("symbol")
		fields, _ := agentSymbolFields(app, symbolId)
		current, err := agentSectionContent(app, section, fields)
		if err != nil {
			return agentResult{}, err
		}
		patch := contentArg()
		for k, v := range patch {
			current[k] = v
		}
		if err := writeSectionContent(app, section, symbolId, current); err != nil {
			return agentResult{}, err
		}
		return agentResult{Content: `{"ok":true}`, Summary: "更新区块字段", Changed: true}, nil

	case "add_section":
		pageId := str("page_id")
		page, err := app.FindRecordById("pages", pageId)
		if err != nil || page.GetString("site") != siteId {
			return agentResult{}, fmt.Errorf("页面不存在或不属于当前站点")
		}
		blockName := str("block")
		// 按稳定标识 folder 匹配，退回展示名——避免依赖数据库里 folder 字段是否已填充
		symbols, _ := app.FindRecordsByFilter("site_symbols", "site = {:site}", "", 0, 0, dbx.Params{"site": siteId})
		var symbol *core.Record
		for _, s := range symbols {
			if recordFolder(s) == blockName || s.GetString("name") == blockName {
				symbol = s
				break
			}
		}
		if symbol == nil {
			return agentResult{}, fmt.Errorf("块不存在: %s", blockName)
		}
		coll, err := app.FindCollectionByNameOrId("page_sections")
		if err != nil {
			return agentResult{}, err
		}
		existing, _ := app.FindRecordsByFilter("page_sections", "page = {:page}", "+index", 0, 0, dbx.Params{"page": pageId})
		index := len(existing)
		if v, ok := args["index"].(float64); ok {
			index = int(v)
		}
		section := core.NewRecord(coll)
		section.Set("page", pageId)
		section.Set("symbol", symbol.Id)
		section.Set("index", index)
		if err := app.Save(section); err != nil {
			return agentResult{}, err
		}
		if patch := contentArg(); len(patch) > 0 {
			if err := writeSectionContent(app, section, symbol.Id, patch); err != nil {
				return agentResult{}, err
			}
		}
		return agentResult{Content: fmt.Sprintf(`{"ok":true,"section_id":"%s"}`, section.Id), Summary: "添加区块 " + blockName, Changed: true}, nil

	case "remove_section":
		sectionId := str("section_id")
		section, err := app.FindRecordById("page_sections", sectionId)
		if err != nil {
			return agentResult{}, fmt.Errorf("区块不存在: %s", sectionId)
		}
		page, err := app.FindRecordById("pages", section.GetString("page"))
		if err != nil || page.GetString("site") != siteId {
			return agentResult{}, fmt.Errorf("区块不属于当前站点")
		}
		entries, _ := app.FindRecordsByFilter("page_section_entries", "section = {:section}", "", 0, 0, dbx.Params{"section": sectionId})
		for _, e := range entries {
			_ = app.Delete(e)
		}
		if err := app.Delete(section); err != nil {
			return agentResult{}, err
		}
		return agentResult{Content: `{"ok":true}`, Summary: "删除区块", Changed: true}, nil

	case "finish":
		return agentResult{Content: `{"ok":true}`, Summary: str("summary"), Done: true}, nil
	}

	return agentResult{}, fmt.Errorf("未知工具: %s", name)
}

/* ------------------------------------------------------------------ */
/* LLM loop                                                            */
/* ------------------------------------------------------------------ */

func callAgentLLM(cfg agentConfig, messages []agentMessage) (agentMessage, error) {
	body, err := json.Marshal(map[string]interface{}{
		"model":       cfg.Model,
		"messages":    messages,
		"tools":       agentTools(),
		"tool_choice": "auto",
		"temperature": 0.6,
	})
	if err != nil {
		return agentMessage{}, err
	}

	req, err := http.NewRequest(http.MethodPost, cfg.BaseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return agentMessage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.APIKey)

	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return agentMessage{}, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		return agentMessage{}, fmt.Errorf("模型返回 %d: %s", resp.StatusCode, string(raw[:minInt(len(raw), 300)]))
	}

	var parsed struct {
		Choices []struct {
			Message agentMessage `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return agentMessage{}, err
	}
	if len(parsed.Choices) == 0 {
		return agentMessage{}, fmt.Errorf("模型返回空结果")
	}
	return parsed.Choices[0].Message, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

/* ------------------------------------------------------------------ */
/* HTTP handler                                                        */
/* ------------------------------------------------------------------ */

func RegisterAgentEndpoints(pb *pocketbase.PocketBase) error {
	pb.OnServe().BindFunc(func(serveEvent *core.ServeEvent) error {
		serveEvent.Router.POST("/api/primo/agent/chat", func(e *core.RequestEvent) error {
			cfg := loadAgentConfig()
			if cfg.APIKey == "" {
				return e.JSON(http.StatusServiceUnavailable, map[string]string{"error": "未配置模型密钥（PRIMO_AGENT_API_KEY）"})
			}
			if e.Auth == nil {
				return e.JSON(http.StatusUnauthorized, map[string]string{"error": "需要登录"})
			}

			var req struct {
				Site     string         `json:"site"`
				Page     string         `json:"page"`
				Message  string         `json:"message"`
				History  []agentMessage `json:"history"`
			}
			if err := e.BindBody(&req); err != nil {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "请求体格式错误"})
			}
			if req.Site == "" || strings.TrimSpace(req.Message) == "" {
				return e.JSON(http.StatusBadRequest, map[string]string{"error": "缺少 site 或 message"})
			}
			if !isSiteDeveloper(e.App, e.Auth, req.Site) {
				// Editors may also drive the assistant; check membership.
				_, err := e.App.FindFirstRecordByFilter(
					"site_role_assignments",
					"site = {:site} && user = {:user}",
					dbx.Params{"site": req.Site, "user": e.Auth.Id},
				)
				if err != nil {
					return e.JSON(http.StatusForbidden, map[string]string{"error": "无权访问该站点"})
				}
			}

			structure, err := agentStructure(e.App, req.Site)
			if err != nil {
				return e.JSON(http.StatusInternalServerError, map[string]string{"error": "读取站点结构失败"})
			}

			w := e.Response
			w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache, no-transform")
			w.Header().Set("X-Accel-Buffering", "no")
			w.WriteHeader(http.StatusOK)

			flusher, _ := w.(http.Flusher)
			send := func(event string, payload interface{}) {
				b, _ := json.Marshal(payload)
				fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b)
				if flusher != nil {
					flusher.Flush()
				}
			}

			send("start", map[string]interface{}{"model": cfg.Model, "sections": len(structure)})

			messages := []agentMessage{{Role: "system", Content: agentSystemPrompt(structure)}}
			for _, h := range req.History {
				if h.Role == "user" || h.Role == "assistant" {
					messages = append(messages, agentMessage{Role: h.Role, Content: h.Content})
				}
			}
			messages = append(messages, agentMessage{Role: "user", Content: req.Message})

			changed := false
			for turn := 0; turn < 10; turn++ {
				reply, err := callAgentLLM(cfg, messages)
				if err != nil {
					send("error", map[string]string{"message": err.Error()})
					break
				}
				if strings.TrimSpace(reply.Content) != "" {
					send("text", map[string]string{"text": reply.Content})
				}
				if len(reply.ToolCalls) == 0 {
					break
				}
				messages = append(messages, reply)

				done := false
				for _, call := range reply.ToolCalls {
					var args map[string]interface{}
					_ = json.Unmarshal([]byte(call.Function.Arguments), &args)
					res, err := runAgentTool(e.App, req.Site, call.Function.Name, args)
					if err != nil {
						send("tool", map[string]interface{}{"name": call.Function.Name, "error": err.Error()})
						messages = append(messages, agentMessage{Role: "tool", ToolCallID: call.ID, Content: `{"error":"` + err.Error() + `"}`})
						continue
					}
					if res.Changed {
						changed = true
					}
					send("tool", map[string]interface{}{"name": call.Function.Name, "summary": res.Summary})
					messages = append(messages, agentMessage{Role: "tool", ToolCallID: call.ID, Content: res.Content})
					if res.Done {
						done = true
					}
				}
				if changed {
					if fresh, err := agentStructure(e.App, req.Site); err == nil {
						send("structure", map[string]interface{}{"structure": fresh})
					}
					changed = false
				}
				if done {
					break
				}
			}

			send("done", map[string]interface{}{"ok": true})
			return nil
		})

		return serveEvent.Next()
	})
	return nil
}
