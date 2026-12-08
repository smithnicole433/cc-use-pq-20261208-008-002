# 便民服务导览

本地社区服务导览及发布性能实验室。用户选择到访日期、时刻和服务类别，查看食堂、公共服务、照料等示例设施，规划步行或无台阶路线，并查看对应服务的可办理时段。所有设施、地点和时段均为合成示例；时段选择仅作为出行参考。

除原有“首页列表 → 选服务 → 选功能”入口外，每个服务功能都有可分享、可直接访问的直达地址，供设施旁二维码扫码后首屏直接呈现路线或时段结果。

## 直达地址（二维码）

地址与页面同源，使用查询参数描述服务、功能、计划到访日期时间和出行条件：

```
/?service=care&feature=route&day=1&time=10:00&mode=stepfree&from=gate&people=1
/?service=care&feature=slots&day=1&time=10:00&people=2
```

- `service`：服务标识，如 `care`（日间照料）、`canteen`（社区食堂）、`terrace`（步行观景台）。
- `feature`：`route` 路线规划或 `slots` 服务时段，一个地址只对应一个功能。
- `day`：计划到访工作日编号 1（周一）–7（周日）；`time`：`HH:MM` 当日时刻。也接受整数 `minutes`（0–1439）。
- `mode`：路线出行模式 `walk` 步行或 `stepfree` 无台阶；`from`：出发入口 `gate` 南门、`north` 北门、`parking` 停车场。
- `people`：时段办理人数 1–12。路线地址同样携带 `people`，时段地址同样携带 `mode/from`，切换功能时条件不丢失。

短参数别名（`s/f/d/t/m/o/p`）与路径形式 `/go/<service>/<feature>`（以及 `/<service>/<feature>`、`#/...` 哈希形式）也可解析；规范地址由 `domain/deeplink.js` 的 `buildDirectHref/buildDirectUrl` 统一生成，浏览器与观测脚本共用同一套解析和校验规则。

直达打开时前端**不请求完整目录** `/data/services`，只并行加载该服务的单条记录 `GET /data/services/<id>`、对应功能的按需脚本块以及该功能自己的数据（路线 `/data/graph`，时段 `/data/windows/<id>`），并以地址条件自动完成首次计算。刷新地址时条件从 URL 重新解析，结果保持一致。服务标识不存在、日期/时刻/模式/入口/人数非法、功能未知时，页面给出明确错误状态（`section.direct-error[data-direct-error|code]`）和“返回服务目录”链接；无台阶模式遇到 `accessible:false` 的服务（如观景台）显示 `inaccessible` 状态，可在页内改步行重算或返回目录。返回目录是对 `/` 的完整导航，不残留直达状态。

## 启动

项目锁定 Node.js 22.23.4、Rollup 3.29.5 和 Playwright Core 1.56.0，使用预装 Chromium 1194。用 `npm run build` 在 dist/lazy 生成分功能加载的实际发布物。随后运行 `node cli.js serve`，终端显示本地回环地址。指定 `--layout eager` 构建单包，已存在的构建目录只允许相同内容重复构建。

`npm test` 运行领域、直达地址契约、真实构建、服务和浏览器测试。使用 `npm run acceptance` 在固定浏览器下以同等工况比较整包和拆包的功能、首屏资源和操作性能（默认工况包含目录轨迹与直达路线、直达时段、普通首页三类轨迹，且两种布局业务结果必须一致）。三类轨迹可按网络工况单独运行：

```
node cli.js examine --config fixtures/slow.json   --layout lazy   # 低带宽移动工况（约 3 Mbps、70ms、CPU 3 倍节流）
node cli.js examine --config fixtures/normal.json --layout lazy   # 普通网络桌面工况
node cli.js examine --config fixtures/slow.json                  # 不加 --layout 时同时构建 eager/lazy 并对比
```

完整样本写入独立结果目录，`node cli.js inspect --report results/<编号>/report.json` 回读并重新核对资源与预算。预算超限退出码 2，运行错误退出码 1。

## 数据与测量

工作日从周一编号 1 到周日 7，时间以当日分钟传递；路段长度为预计通行秒数，通道只允许在开放区间内通过，若提前抵达可等待开放，路线时长含等待，无台阶路线排除楼梯。服务是否开放以抵达时刻为准。时段选择考虑到达时间、可用人数和当前日期。目录和时段查询是只读的；单服务记录接口为 `/data/services/<id>`，与完整目录 `/data/services` 相互独立。

每轮测量为独立 Chromium 上下文，网络、CPU、字号与视窗由工况指定。检查真实出现的设施和时段、规划路径与楼层、脚本真实加载范围。目录轨迹首屏时长取导航起点至服务目录准备完成（`guide-ready`），功能时长取异步操作开始（`<feature>-load-begin`）至业务结果渲染标记（`<feature>-load-end`）；直达轨迹以同一对标记界定功能加载阶段，并额外记录导航起点到直达业务就绪标记 `direct-ready` 的 `directReadyMs`（首次可操作时间）。资源按请求开始时间归入 `home/search/route/slots` 阶段，传输量包含网络开销，导航单独计量。gzip 与 Brotli 资源尺寸都随实际产物清单登记，静态资源按协商编码传输。预算使用样本最近排名 p95，小量样本时即最大值。报告包含原始页面标记、HTTP 记录、资源与用户结果，比较时要求同一工况、浏览器版本及一致的业务结果；`checkFeatureBoundary` 强制直达路线首屏不含时段块、直达时段首屏不含路线块，且未选择功能不产生其脚本或数据请求。布局偏移按无近期输入的会话窗口最大和计算；交互期间发生但排除在 CLS 外的原始偏移仍保留。
