# ZeroGuess · 弗一把盲猜机器人

> 开局只知道 646 个 ID，其余全靠一局一局问出来。

一个自动玩 [弗一把 / csgofriberg](https://shnlfriberg.online/)（CS Major 选手猜测游戏）的机器人。
它**不背答案**：开局只有选手名单，所有属性都从对局反馈里学，学到的结果跨局累积，打得越多越准。

站点是公开的开源项目（[shnlfriberg/csgofriberg](https://github.com/shnlfriberg/csgofriberg)），
这个仓库是独立的第三方客户端，和站点官方无关。

---

## 为什么叫 ZeroGuess

猜选手的游戏，答案无非是「谁」。市面上的写法通常是先把 646 名选手的国家、队伍、
年龄、Major 冠军数全抓下来，建一张表，开局查表——五局五胜，但那是把答案背下来了。

ZeroGuess 反过来：**开局是白纸**。它唯一的信息优势是「记得自己猜过谁」。
每猜一个人，服务端会告诉你这个人的国家、赛区、队伍、年龄、位置、冠军数、出场数、
是否现役是不是答案；它就把这些写进记忆，再用线索反推。记忆删掉，它就退回白纸。

这也让胜率曲线有了意义：不是「准不准」，而是「学得快不快」。

## 现在什么水平

单人 `beginner`，每局 8 次机会，59 局训练曲线（2026-12-01）：

| 局数 | 胜率 | 平均猜数 | 已学会 |
| --- | --- | --- | --- |
| 1–5 | 0% | 8.0 | 43 |
| 6–10 | 20% | 7.0 | 78 |
| 21–25 | 0% | 8.0 | 182 |
| 26–30 | 40% | 6.0 | 247 |
| 41–45 | 60% | 5.2 | 340 |
| 51–55 | 60% | 5.2 | 388 |
| 56–59 | 25% | 6.8 | 413 |

前 25 局 12% 胜率，后 25 局 32%；平均猜数 7.3 → 6.4，最好的几档 5.2。
2026-12-03 复测时记忆到 494 人，`beginner` 12 局 7 胜（58%，平均 5.4 猜），
`normal` 4 局 1 胜（25%）——冷门选手多，记忆缺口还很明显。

同期站点全站平均是 38% 胜率 / 4.4 猜。我们暂时低于大盘，但大盘是「知道得更多」的人类；
ZeroGuess 的价值在于它是从零开始长出来的。

## 它怎么玩

1. **探索**：记忆里没有的人，按输入框补全的方式随机挑——抽一个首字母，再从该字母下随机选一个名字。
2. **记录**：拿到反馈，把此人的属性写进 `data/learned.json`，跨局累积。
3. **约束**：每条反馈同时给出相对信息（同赛区 / 不是这个队 / 年龄更大 / 冠军数差 1 以内……），
   全部转成谓词。
4. **推理**：用谓词过滤记忆里的人；只剩 1 个就是答案，剩几个就按属性熵挑最能劈开集合的那个。
5. **兜底**：记忆里没人符合，就继续探索新人——每输一局也多认识 8 个人，下一局更强。

另外它刻意**不像机器**：猜之前有 1–5 秒不等的读盘/思考停顿，打字按昵称长度算，
偶尔还会「盯着屏幕发呆」。八次猜测在几百毫秒内交卷的账号，一眼就是脚本。

## 快速开始

需要 Node.js 20+（开发环境是 v24）。

```bash
npm install
npm run roster        # 拉选手名单（只有 id + 昵称，没有属性）
npm run train         # 40 局 beginner 训练，边打边学
npm run analyze       # 按 5 局一档汇总胜率 / 猜数 / 记忆量
```

常用命令：

```bash
node src/bot-solo.mjs normal 20          # 换难度继续训练
node src/match-test.mjs beginner         # 两个机器人建房 BO1 对打
node src/bot-soup.mjs beginner 1         # 海龟汤模式（24 次提问/猜人预算）
node src/bot-online.mjs <user> <pass> beginner 600   # 真实账号挂随机匹配
```

`data/learned.json` 是机器人的记忆，`data/training-log.jsonl` 是每局结果。
两个文件都是运行时产物，默认不进仓库；删掉记忆就从白纸重来。

## 目录

```
src/
├── pow.mjs              # PoW 求解（复刻服务端 modifiedSha256）
├── lib/http.mjs         # Cookie jar + PoW 自动续期 + 游客/登录会话
├── lib/human.mjs        # 拟人节奏：思考、打字、发呆
├── fetch-roster.mjs     # 只拉名单（补全用，无属性）
├── brain.mjs            # 零知识大脑：属性记忆 + 约束推理 + 选人
├── bot-solo.mjs         # 单人训练循环（也是学习曲线实验）
├── bot-soup.mjs         # 海龟汤：二分提问 + 属性收窄 + 猜人
├── room-bot.mjs         # Socket.IO 多人房间机器人
├── bot-online.mjs       # 真实账号排队打随机匹配
├── match-test.mjs       # 两个机器人互相对战
├── analyze-training.mjs # 训练日志 → 学习曲线
├── register.mjs         # 注册（线上被极验拦下，仅作协议记录）
└── login.mjs            # 校验账号密码
```

## 协议备忘

| 机制 | 说明 |
| --- | --- |
| PoW | `POST /api/pow/challenge` → 算 nonce 使 sha256 前 17 bit 为 0 → `verify` 换 10 分钟 Cookie |
| 注册 | 生产强制 GeeTest v4，脚本过不了，账号由人工注册 |
| 单人 | `game/start {mode, variant}` → `game/:id/guess {playerId}`，8 次机会 |
| 房间 | Socket.IO：`room:create` / `room:join` / `room:ready` / `game:start` / `game:guess` |
| 匹配 | `match:start {dbType, anonymous}`，要求登录 + 邮箱已验证；服务端按难度和匹配池配对 |
| 海龟汤 | `game/start {variant:"turtle-soup"}` → `question {field,value,requestId,version}`，24 次预算 |
| 反馈 | 文本属性 `correct` / `wrong`，同赛区为 `close`；数值属性（年龄 ±3、冠军 ±1、出场 ±1）另有 `higher` / `lower` |

一个值得记下来的坑：`matchmaking_restricted` 是管理员手工开关，进池后照样返回
`queued:true`，但永远不会被配对——表现是静默排队。排查时可以用同一套资格检查的
图寻匹配 `location:match:join` 探一下，能入队就说明账号干净。

## 合规边界

- 只用公开 API 和公开仓库代码，没有绕过人机验证、限流或权限；
- PoW 按协议实算，没有伪造 Cookie / token；
- 不做多身份并发薅接口；
- 机器人只在自己建的房间、或用户提供的已验证账号的匹配队列里活动；
- 单人训练是「自己跟自己玩」，不影响别人的对局。

## 已知限制

- **随机匹配经常排不到人**：站点多人对局量不高，工作日下午实测 beginner 240 秒、
  normal 180 秒都是 0 对手；晚间或房间码约人更现实。
- `normal` 难度胜率只有 25%，记忆覆盖还不够；海龟汤 3 局全负，机制通了但候选一空就放弃。
- 目前只覆盖经典单人、多人房间、海龟汤；图寻、卡牌连接、每日挑战还没做。
- 站点更新可能改协议，代码按 `v0.3.10` / `4ef158e` 对齐。

## 致谢

站点协议参考了官方开源仓库 `shnlfriberg/csgofriberg`（AGPL-3.0）。
该仓库只作为只读参考资料，不随本项目分发。

## License

MIT