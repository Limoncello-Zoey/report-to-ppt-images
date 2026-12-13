# report-to-ppt-images

把本地报告或文字材料做成 **16:9 图片版 PPTX**，同时生成一份按页排列、可直接修改的 Markdown 讲稿。这个 Codex Skill 会根据汇报对象和时长安排内容，制作 HTML 页面，再用 Playwright 截图、用 PptxGenJS 封装成演示文稿。

**每张幻灯片只有一张铺满页面的图片。** 换电脑播放时无需安装制作时用的字体，但不能在 PowerPoint 里单独编辑文字和图表。需要改版时，可以修改保留的 HTML 源文件，再重新导出。

## 快速开始

准备 Node.js 20 或更高版本、npm 和演示文稿所需的字体。以下命令适用于 Bash，示例将 Skill 安装到 `~/.codex/skills/`：

```bash
git clone https://github.com/Limoncello-Zoey/report-to-ppt-images.git ~/.codex/skills/report-to-ppt-images
cd ~/.codex/skills/report-to-ppt-images/scripts
npm ci
npx playwright install chromium
node deck.mjs doctor
```

环境检查通过后，在存放报告的工作目录里打开 Codex。假设材料是 `report.md`，可以这样发起任务：

> 使用 $report-to-ppt-images 把当前目录的 report.md 做成一份 8 分钟的课程答辩 PPT，输出到 ./defense。重点讲实验结果和局限，保留原始数据和单位。先给我看整体方案，确认后生成 PPTX 和逐页讲稿。

### 选择协作方式

| 模式 | 可以这样说 | 需要你确认的内容 |
| --- | --- | --- |
| `guided`（默认） | 先给我看整体方案。 | 集中确认分页、重点图表和视觉风格，之后直接出稿。 |
| `delegated` | 一键直出，不用确认。 | 无需中途确认，按材料和要求完成制作与检查。 |
| `detailed` | 先看样张，再逐页给我看预览。 | 先确认大纲、设计和样张，再逐页审阅，也可以把部分页面交给 Codex 决定。 |

## 查看和修改成稿

在指定的项目目录中可以找到以下文件。讲稿单独保存为 Markdown，不嵌入 PowerPoint 备注区。

| 路径 | 内容 |
| --- | --- |
| `exports/<name>.pptx` | 用于放映的演示文稿 |
| `speaker-notes.md` | 按最终页序汇总的讲稿草稿 |
| `slides/<id>/render.png` | 单页预览图 |
| `slides/<id>.html`、`notes/<id>.md` | 每页的画面源文件和讲稿源文件 |
| `plan.json` | 分页、设计方案和审阅状态 |

续改时，告诉 Codex 原项目目录和要改的页即可。例如：

> 继续修改 ./defense，把第 4 页的表格改成柱状图，保留单位和样本量。同步修改这一页的讲稿，检查后重新导出。

如果手动修改过 `speaker-notes.md`，请先把改动合并到对应的 `notes/<id>.md`。脚本默认不会覆盖手动修改过的总稿，具体流程见[讲稿制作与同步](references/runtime.md#讲稿制作与同步)。

## 开发与参考

[SKILL.md](SKILL.md) 说明如何规划和制作页面。[运行脚本](scripts/deck.mjs) 负责管理项目、渲染、汇总讲稿和验证导出文件；仅运行 `init` 不会自动撰写幻灯片或讲稿。

在仓库根目录运行 `node --test scripts/deck.test.mjs` 执行测试。Chromium 无法启动时，依赖浏览器的用例会跳过。

- [运行命令与项目目录](references/runtime.md)
- [页面与视觉设计](references/authoring.md)
- [逐页讲稿写作](references/speaker-notes.md)
- [第三方素材与许可说明](references/THIRD_PARTY_NOTICES.md)
