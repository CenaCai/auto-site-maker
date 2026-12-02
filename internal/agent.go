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

// findSymbolByName resolves a block by its stable folder key, falling back to
// the display name — the model may only remember one of the two.
func findSymbolByName(app core.App, siteId, name string) *core.Record {
	symbols, _ := app.FindRecordsByFilter("site_symbols", "site = {:site}", "+created", 0, 0, dbx.Params{"site": siteId})
	for _, s := range symbols {
		if recordFolder(s) == name || s.GetString("name") == name {
			return s
		}
	}
	return nil
}

func slugify(s string) string {
	var b strings.Builder
	last_dash := false
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			last_dash = false
		case r == '-' || r == '_' || r == ' ':
			if !last_dash && b.Len() > 0 {
				b.WriteByte('-')
				last_dash = true
			}
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		out = "page"
	}
	return out
}

// agentBlockCatalog lists what this site can actually build with.
func agentBlockCatalog(app core.App, siteId string) ([]map[string]interface{}, error) {
	symbols, err := app.FindRecordsByFilter("site_symbols", "site = {:site}", "+created", 0, 0, dbx.Params{"site": siteId})
	if err != nil {
		return nil, err
	}
	out := make([]map[string]interface{}, 0, len(symbols))
	for _, s := range symbols {
		fields, _ := agentSymbolFields(app, s.Id)
		list := make([]map[string]interface{}, 0, len(fields))
		for _, f := range fields {
			if f.GetString("parent") != "" {
				continue // 子字段由父字段的 repeater 表达
			}
			key := f.GetString("key")
			if key == "" {
				key = f.GetString("name")
			}
			list = append(list, map[string]interface{}{"key": key, "type": f.GetString("type"), "label": f.GetString("label")})
		}
		out = append(out, map[string]interface{}{
			"block":  recordFolder(s),
			"name":   s.GetString("name"),
			"fields": list,
		})
	}
	return out, nil
}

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
			"name":        "list_blocks",
			"description": "列出这个站点可用的区块及其字段，创建页面前必须先调用它确认能用的块与字段名",
			"parameters":  obj(map[string]interface{}{}),
		}},
		{"type": "function", "function": map[string]interface{}{
			"name":        "create_page",
			"description": "新建一个页面并填充内容。block 必须是 list_blocks 返回的块名；blocks 数组的顺序就是页面从上到下的顺序。",
			"parameters": obj(map[string]interface{}{
				"name": str,
				"slug": map[string]interface{}{"type": "string", "description": "URL 路径，省略则按名称生成"},
				"blocks": map[string]interface{}{
					"type": "array",
					"items": map[string]interface{}{
						"type": "object",
						"properties": map[string]interface{}{
							"block":   str,
							"content": anyObj,
						},
					},
				},
			}, "name", "blocks"),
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
	return fmt.Sprintf(`你是 Primo 编辑器内的建站助手。你能做两件事：改现有页面，或新建页面。

## 先判断意图，再选工具
- 用户说"做一个页面 / 新建落地页 / 加一页 / 帮我建一个 XX 页面" → **建页**：先 list_blocks 看有哪些块，再 create_page 一次建好（含各块文案）。
- 用户说"改一下 / 换成 / 更简洁 / 加个区块 / 删掉" → **改页**：用 set_section_content、add_section、remove_section，只动他提到的部分。
- 意图不清时先问一句，不要猜着建整页。

## 建页规则
1. 块必须来自 list_blocks 返回的 block 字段，字段名必须与 fields 里的一致。
2. 块的顺序就是页面从上到下的顺序：通常 nav → hero → 2~4 个内容块 → cta/footer。
3. 文案要具体、可直接上线。禁止占位符、禁止 lorem ipsum。
4. 图片字段不要编造 URL，留空，让用户后续上传。
5. 站点里没有合适的块时，如实告诉用户"这个站点只有这几个块"，不要硬凑。

## 通用规则
6. 用户用什么语言，就用什么语言写文案。
7. 一次回复内可以连续调用多个工具；全部完成后调用 finish。
8. 不要在正文里贴 JSON 或代码。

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
	Content  string
	Summary  string
	Done     bool
	Changed  bool
	PageID   string
	PageSlug string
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
	case "list_blocks":
		catalog, err := agentBlockCatalog(app, siteId)
		if err != nil {
			return agentResult{}, err
		}
		return agentResult{Content: mustJSON(catalog)}, nil

	case "create_page":
		pageName := strings.TrimSpace(str("name"))
		if pageName == "" {
			return agentResult{}, fmt.Errorf("缺少页面名称")
		}
		slug := slugify(str("slug"))
		if slug == "page" && str("slug") == "" {
			slug = slugify(pageName)
		}

		pageTypes, err := app.FindRecordsByFilter("page_types", "site = {:site}", "+created", 1, 0, dbx.Params{"site": siteId})
		if err != nil || len(pageTypes) == 0 {
			return agentResult{}, fmt.Errorf("这个站点还没有页面类型，无法建页")
		}

		pagesColl, err := app.FindCollectionByNameOrId("pages")
		if err != nil {
			return agentResult{}, err
		}
		last, _ := app.FindRecordsByFilter("pages", "site = {:site}", "-index", 1, 0, dbx.Params{"site": siteId})
		index := 0
		if len(last) > 0 {
			index = last[0].GetInt("index") + 1
		}

		page := core.NewRecord(pagesColl)
		page.Set("name", pageName)
		page.Set("slug", slug)
		page.Set("site", siteId)
		page.Set("page_type", pageTypes[0].Id)
		page.Set("parent", "")
		page.Set("index", index)
		if err := app.Save(page); err != nil {
			return agentResult{}, err
		}

		sectionsColl, err := app.FindCollectionByNameOrId("page_sections")
		if err != nil {
			return agentResult{}, err
		}

		blocks, _ := args["blocks"].([]interface{})
		added := make([]string, 0, len(blocks))
		for i, raw := range blocks {
			item, _ := raw.(map[string]interface{})
			if item == nil {
				continue
			}
			blockName, _ := item["block"].(string)
			symbol := findSymbolByName(app, siteId, blockName)
			if symbol == nil {
				continue
			}
			content, _ := item["content"].(map[string]interface{})

			section := core.NewRecord(sectionsColl)
			section.Set("page", page.Id)
			section.Set("symbol", symbol.Id)
			section.Set("index", i)
			if err := app.Save(section); err != nil {
				return agentResult{}, err
			}
			if len(content) > 0 {
				if err := writeSectionContent(app, section, symbol.Id, content); err != nil {
					return agentResult{}, err
				}
			}
			added = append(added, blockName)
		}

		payload := map[string]interface{}{"ok": true, "page_id": page.Id, "slug": slug, "blocks": added}
		return agentResult{
			Content:  mustJSON(payload),
			Summary:  fmt.Sprintf("创建页面「%s」（%d 个区块）", pageName, len(added)),
			Changed:  true,
			PageID:   page.Id,
			PageSlug: slug,
		}, nil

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
		symbol := findSymbolByName(app, siteId, blockName)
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
					if res.PageID != "" {
						// 抽屉据此给出"打开新页面"的入口，用户不必回站点列表找。
						send("page_created", map[string]interface{}{"page_id": res.PageID, "slug": res.PageSlug})
					}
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
