# 运行约定

## 项目目录

每个项目放在用户指定的 `PROJECT_DIR` 下：

```text
.ppt-image-work/<name>/
  source/              # 输入副本、source-manifest.json
  plan.json            # 分页、视觉、交互模式、指纹和审阅状态
  slides/<id>.html
  slides/<id>/render.png
  notes/<id>.md        # 与每页一起创作的讲稿源文件
  speaker-notes.md     # 按当前页序汇总的可修改讲稿草稿
  reviews/             # 用户确认、视觉/讲稿核对记录与人工稿备份
  exports/<name>.pptx
  previews/contact-sheet.png
```

## 环境检查

`node "$SKILL_DIR/scripts/deck.mjs" doctor` 检查 Node >= 20、npm 依赖、Chromium/Chrome/Edge 和字体。允许使用 `/mnt/c/Windows/Fonts` 中的字体，但在 HTML 里使用前必须记录字体文件路径或可验证名称。没有浏览器时提示 `npx playwright install chromium`；不要静默改用不兼容的渲染器。

## 依赖与命令

Skill 的 `scripts/package.json` 锁定 Playwright 与 PptxGenJS 版本。首次运行在 `scripts/` 执行 `npm install`。命令：

```bash
node "$SKILL_DIR/scripts/deck.mjs" init <project-dir> <name> <source.md> [--mode guided|delegated|detailed] [--text "本次模式选择原话"]
node "$SKILL_DIR/scripts/deck.mjs" set-mode <project-dir> <name> <guided|delegated|detailed> --text "本次模式选择原话"
node "$SKILL_DIR/scripts/deck.mjs" record-review <project-dir> <name> <brief|outline|design|samples|slide:id> <approved|delegated> --text "真实用户回复或明确委托原话"
node "$SKILL_DIR/scripts/deck.mjs" render <project-dir> <name>
node "$SKILL_DIR/scripts/deck.mjs" render <project-dir> <name> --slide <id>
node "$SKILL_DIR/scripts/deck.mjs" review-visual <project-dir> <name> --slide <id> --status pass --notes "..."
node "$SKILL_DIR/scripts/deck.mjs" review-notes <project-dir> <name> --slide <id> --status pass --notes "核对画面对应、数据与讲述结果"
node "$SKILL_DIR/scripts/deck.mjs" assemble-notes <project-dir> <name>
node "$SKILL_DIR/scripts/deck.mjs" export <project-dir> <name>
node "$SKILL_DIR/scripts/deck.mjs" verify <project-dir> <name>
```

命令中的 `project-dir` 是该演示稿自己的完整项目目录，而非其父目录。`init` 默认 guided；已有项目禁止重新初始化覆盖。每次调用按用户本次指令选择模式；不能因为旧项目保存了 delegated 就默认本次仍然一键。用 `set-mode` 迁移旧项目或切换模式；切换会清除旧交互批准，不改变原材料、HTML 和讲稿。若本次只改已授权的局部内容，沿用相关有效决定，不为了命令记录重新向用户提问。

## 三种交互门禁

- **guided**：完成分页、重点表达、图表/图片、字体等整体方案后，只记录一次 `record-review ... brief approved --text "用户回复"`；此后页面制作、样张、视觉和讲稿核对都在内部完成，不再要求 outline/design/samples 或逐页批准。
- **delegated**：初始化或切换时记录一键委托，直接完成规划与制作，无需 `record-review`；不向用户提问题。内部检查和其他质量条件仍然完整执行。
- **detailed**：整体方向记录 `outline`、`design`、`samples`；逐页讨论真实预览后记录 `slide:s01` 等确认。用户明确将某些页或余下页面交给 Agent 时，可对这些页记录 `delegated` 与原话，不强制其逐一重复授权。

`brief` 绑定整体计划（分页、视觉与重点页选择），不会因计划内的普通 HTML 创作新增确认。逐页确认还绑定该页 HTML；实质修改后需按用户授权范围更新记录。不要通过把“内部复核完成”写进用户确认来绕过门禁。真实的用户回复只能由实际对话提供，脚本无法替 Agent 判断其语义。

`render` 不受人工确认门禁阻塞，因此可以先生成详细模式需要讨论的真实预览。它等待网络空闲、字体、图片及 `window.__PPT_READY__`，拒绝损坏图片；支持只渲染某一页，未创作的其他页不阻塞样张。每页保存 HTML、PNG 与计划指纹。`review-visual` 只记录当前渲染的检查结果；记录前必须实际看图，不能以脚本成功代替视觉审阅。

## 讲稿制作与同步

主 Agent 或页面负责人先创作 `notes/<id>.md` 的实际讲述正文（可含时长和演示提示）；逐页对照页面与材料后，主 Agent 用 `review-notes` 记录 pass/fail 及核对说明。该记录绑定讲稿、HTML 和当前计划，不增加任何用户确认。缺页、空稿或过期核对均阻止组装与导出。

`assemble-notes` 按 `plan.slides` 的实际顺序汇总，自动添加页码、稳定 id 和最终标题；不自动写讲稿正文。总稿位于项目根 `speaker-notes.md`。人工修改总稿后，默认拒绝覆盖：续改时先把人工修改合并回相关 `notes/<id>.md`，重新核对后运行：

```bash
node "$SKILL_DIR/scripts/deck.mjs" assemble-notes <project-dir> <name> --replace-after-merge
```

此命令先将人工稿完整备份到 `reviews/speaker-notes-manual-<timestamp>.md`，再生成新总稿。不能把该选项当作跳过合并的开关。用户直接编辑交付后的 Markdown 不需要运行命令；仅在下一次重新导出时进行同步。

`export` 要求当前模式的交互记录、完整且新鲜的讲稿和逐页 PNG/视觉检查全部通过，再生成图片版 PPTX。`verify` 对照当前计划、导出哈希、讲稿和渲染，解包核对页数和每页对象；PPTX 不通过时不能称为已完成。事实准确性、讲稿对应与视觉质量由 Agent 审阅，脚本负责存在性、版本和结构校验。

## 续改

修改某页 HTML 后重渲染该页，重做视觉与讲稿核对、组装总稿，再导出验证；不能复用旧 PNG。计划变更会使绑定旧计划的检查过期，按脚本提示重做；仅改讲稿不必重新渲染，但要重做讲稿核对与组装。重新排序时，页序以 `plan.slides` 为准，文件名不决定最终页序。

不要并发运行会回写 `plan.json` 的命令（包括 render 和各种 review）；由主 Agent 串行合并状态。子 Agent 可以并行写各自拥有的 HTML、逐页稿件与检查报告，具体分工见 [并行协作](parallel-work.md)。
