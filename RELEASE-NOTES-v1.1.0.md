# Look v1.1.0 更新材料（GitHub 同步用）

> 把本文件夹内容整体覆盖到仓库根（README、src、docs、scripts、tools、bat、免责声明、LICENSE、.gitignore），然后按 `docs/发布流程.md` 提交、打 tag `v1.1.0`、发 Release。
> Release 附件用绿色版 zip（昨天已打好：`D:\Look版本\Look v1.1.0.zip`，上传时建议改名 `Look-v1.1.0.zip` 与 README 链接一致）。

---

## 一、Release 文案（直接复制到 GitHub Releases 描述框）

## Look v1.1.0

本地 AI 视频工作台：商品图 → 白底主图 → 8 镜带货片，多账号 / 多平台并行，全部跑在本机。

### 更新内容

- 修复已知 bug
- 商品词库从 3000+ 条增量至 14000+ 条，更能根据名称理解
- 优化 UI 排版逻辑
- 任务放置后台，不影响用户其他使用
- 新增 AI 平台开关（单次使用一个平台），避免任务流混乱
- 新增仅音效、背景音乐等勾选项
- 优化账号重名、改名等排列识别
- 账号真额度识别，不死氪
- 浅度适配 WorkBuddy（其他 AI 平台未做，或有 bug 可自行解决）
- 其他复位、修复、自检

### 已知未修复

- AI 平台界面偶会挡住添加任务等其他界面（优先级太高）。多次点击页面右上「看页面 / 返回看板」即可恢复，不影响其他功能。

### 注意

- 切换网络环境可能会导致显示生成失败，但视频其实已生成，可自行点进账号面板查看
- 推荐搭配 AI 工具使用：把「文档 / AI使用说明」丢给 AI
- 账号首次登录会有图像验证，请手动验证，通过后会自行继续任务
- 其他 AI 生成类（场景、漫剧等）暂未更新，有想法可交流（非广）
- 下版本会加入更新补丁功能，往后无需再重下启动包

### 反馈回答

- 移动端窗口识别等与 PC 端不同，需要时间；另外 iOS 端机器级监管严格，操控指令等实施困难，安卓端相对好一些。

---

下载：见下方 Assets（`Look-v1.1.0.zip`，解压即用，无需安装）

SHA256: `（发布前用 Get-FileHash 算出后贴到这里）`

---

## 二、本材料相对仓库当前 v1.0.0 的变更清单

| 文件 | 变更 |
|---|---|
| `src/package.json` | version 1.0.0 → **1.1.0** |
| `src/index.html` | 顶栏版本角标 v1.0 → **v1.1**（+ 新建任务弹层环节开关 / 产出区改版） |
| `src/main.js` / `preload.js` / `renderer.js` / `task-ui.js` / `style.css` | 平台开关 / 后台运行 / 焦点锁 / 产出区明文与缩略卡适配等全部最新代码 |
| `src/lib/` | 全部更新，**新增 10 个**：bg / brief / catalog（14000+ 词库）/ lexicon / media / verifygate / viral / wear / workbuddy-agent / workbuddy-driver |
| `src/_t/` | 自检 3 套 → **22 套**（新增平台开关 / 环节开关 / 后台运行 / 产出区 / 推送链路 / 图像验证重排等开发自检） |
| `src/docs/` | 使用说明 / AI使用说明 / 免责声明 更新到 11-30 版 |
| `docs/使用说明.md` | 更新到 11-30 版，并**去掉对内部文档的引用**（对外版） |
| `docs/项目结构.md` | 重写：lib 24 个 / _t 22 套 / 形态 20 + 111 专属，与 v1.1.0 实际结构一致 |
| `免责声明.md`（仓库根） | 同步最新版（与 src/docs 一致） |
| `tools/doctor.ps1` | 同步最新版（含 ELECTRON_RUN_AS_NODE 守卫检查等） |
| `README.md` | 下载链接 → `Look-v1.1.0.zip`；功能列表补平台开关 / 后台运行 / 真额度识别；rcedit 示例版本 → 1.1.0.0 |
| `docs/发布流程.md` / `docs/常见问题.md` / `scripts/build-release.ps1` / `LICENSE` / `.gitignore` / bat ×4 / `rcedit-x64.exe` | 未改动（随材料一起带上，方便整体覆盖） |
| `RELEASE-NOTES-v1.1.0.md` | 本文件，**只放本地，不要提交到仓库** |

### 注意事项

1. `src/_t/test-pub-route.js` 引用了作者本机的真实任务数据做真跑断言——克隆仓库的人在本地跑 `_t` 会有这一套失败，属正常，不影响程序运行。介意的话可以把该文件从仓库移除，但那样自检与文档里的「22 套」要相应改口径。
2. `src/` 按 v1.0.0 的开源口径**不含赞助相关文件**（assets 收款码、support.html / support.js），与之前保持一致。
3. 版本号三处已同步：`src/package.json` = 1.1.0、`src/index.html` 角标 = v1.1、`renderer.js` 无硬写版本（运行时从 package.json 读）。
4. 提交前建议在 `src` 里最后跑一遍：`for f in main.js preload.js renderer.js task-ui.js support.js lib/*.js; do node --check "$f" || echo "SYNTAX FAIL: $f"; done`（本材料 51 个 JS 已全过语法检查，22 套自检三处全绿）。
