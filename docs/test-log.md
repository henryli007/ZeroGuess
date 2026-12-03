# 实测记录

时间：2026-11-30 ～ 2026-12-01（Asia/Shanghai）
站点：`https://shnlfriberg.online/`，`/api/health` → `0.3.10` / commit `4ef158e`
本机：Node v24.22.2，无浏览器

## 1. PoW

```
POST /api/pow/challenge {}                      -> difficulty 17
POST /api/pow/challenge {"profile":"register"}  -> difficulty 19
POST /api/pow/verify {id,nonce}                 -> 200 + csgofriberg_pow（10 分钟）
```

19 bit 纯 JS 求解约 4.3 秒。register profile 的 challenge 只能由注册接口用
`X-Register-PoW-Id` / `X-Register-PoW-Nonce` 消费（走 `/api/pow/verify` 会 purpose 不匹配）。

## 2. 注册

```
POST /api/auth/register （带合法 19 bit PoW） -> 400 {"code":"GEETEST_REQUIRED"}
```

生产强制极验 v4，未做任何验证码绕过，账号由人工注册。

## 3. 账号

```
POST /api/auth/login {"username":"agent"} -> 200
GET  /api/auth/me -> {"id":5489,"role":"user","emailVerified":true}
```

- `match:start {dbType:"beginner"}` → `{"queued":true}`，准入检查通过；
- 排队 240 秒无对手，`match:cancel` → `{"ok":true}`（该时段队列里没人，不是接口问题）；
- 多人排行榜有历史活跃数据（榜首 924 次猜测 / 837 胜），池子里平时是有真人的。

## 4. 零知识开局

按用户要求**不预下载选手属性**。机器人只从 `GET /api/players/list` 拿 646 个
`id + nickname`（就是输入框补全的数据，无任何属性），属性全部来自对局反馈，
存进 `data/learned.json` 跨局累积。

第一版曾把 646 人的属性全量抓下来（`/api/players?search=` 扫了约 75 次请求），
当场 5 局 5 胜、3 局 3 胜——但那等于背答案，已按要求删掉数据集和采集脚本。

## 5. 学习曲线（beginner 单人训练）

每局最多 8 猜；「已学会」指记忆里有多少名选手的完整属性。

| 局数 | 胜率 | 平均猜数 | 已学会 |
| --- | --- | --- | --- |
| 1–5 | 0% | 8.0 | 43 |
| 6–10 | 20% | 7.0 | 78 |
| 11–15 | 20% | 7.0 | 111 |
| 16–20 | 20% | 7.0 | 146 |
| 21–25 | 0% | 8.0 | 182 |
| 26–30 | 40% | 6.0 | 247 |
| 31–35 | 0% | 8.0 | 288 |
| 36–40 | 20% | 6.6 | 322 |
| 41–45 | 60% | 5.2 | 340 |
| 46–50 | 40% | 5.8 | 367 |
| 51–55 | 60% | 5.2 | 388 |
| 56–59 | 25% | 6.8 | 413 |

总计 59 局 15 胜（25%），记忆 415/646。前 25 局胜率 12%，后 25 局 32%，
平均猜数 7.3 → 6.4（最好的几档 5.2）。完整日志 `data/training-log.jsonl`，汇总命令 `npm run analyze`。

## 6. 多人房间（两个学习中的机器人）

`room:create` → `room:join` → `room:ready` → `game:start`，BO1，共 8 小局：

```
round 1: 双方 8 猜全空（answer jackasmo）
round 2: 全空（answer moseyuh）
round 3: 全空（answer cacanito）
...
最终局：host 猜中 bymas，match:over reason=score
```

两个机器人都在边打边记，一局下来各自多认识 6–8 人；房间对战结束后
`learned` 从 205 涨到 245。

记忆涨到 415 人后再打一局 BO1：guest 3 猜命中 `Fallen`（FURIA），
host 还在第 2 猜，`match:over` 正常判定。

## 7. 结论

- 注册被极验挡住（人工完成），登录、排队、房间、单人全部可用；
- 零知识机器人能靠反馈逐步建立选手画像，猜数从 8.0 降到 5.5–7.0，胜率随记忆量上升；
- 完全学会（覆盖 646 人）约需 80–100 局，之后每局都能靠约束推理收敛。

## 8. 2026-12-03 复测（记忆 420 → 494）

站点仍是 `0.3.10` / `4ef158e`，登录 Cookie 未失效，PoW 正常。

单人复测（记忆起步 420 人）：

| 模式 | 局数 | 胜 | 胜率 | 备注 |
| --- | --- | --- | --- | --- |
| beginner | 12 | 7 | 58% | 今天新记 48 人，末局记忆 468 |
| normal | 4 | 1 | 25% | 池子里冷门选手多，记忆缺口明显 |

今日 16 局 8 胜，平均 5.8 猜；累计 75 局 23 胜（31%），
站点全站平均是 38% / 4.4 猜——差距主要来自「不背题库」。

海龟汤（`bot-soup.mjs`，24 次提问/猜人预算）跑了 3 局全负：
提问链路正常（年龄/出场/冠军二分，队伍、国籍、位置都能正确收窄，
例如收窄到 `NRG`、`芬兰`），但候选集合一空就 `giveup`，
说明汤模式的瓶颈是记忆覆盖，不是协议。日志不写入 `training-log.jsonl`。

随机匹配两次实测均为 0 对手：beginner 240 秒、normal 180 秒；
账号 `agent` 的 `/api/stats/me` 仍是 `totalGames:1, wins:0`（此前的一次手动测试），
即**至今没有打过一场真正的排位匹配**。站点多人榜有 24.5 万场历史对局，
所以不是接口问题，是当前时段队列里没人。

结论：单人模式已能稳定压到 5–6 猜、六成上下胜率；normal 和海龟汤还是短板；
线上对战卡在「排不到人」，需要挑活跃时段（晚间）或用房间码约人。

## 9. 「是不是被当成机器人 / 进错地方了」排查（2026-12-03 下午）

入口核对：`RoomBot.queue()` 发的是 `match:start {dbType, anonymous:false}`，
和网页端 `MultiLobby` 的 `matchOptionsRef.current` 完全一致；socket 握手后
`identity:self` 返回 `u:5489`，服务端 `queued:true`，没有 `RATE_LIMITED` /
`EMAIL_VERIFICATION_REQUIRED` / `MATCHMAKING_COOLDOWN`。

是否进了受限池：`matchmaking_restricted` 是管理员手工开关，进池后
`queueOrTakeOpponent` 只会写队列、永远不配人（静默排队）。用同一套资格检查的
图寻匹配做了探测：

```
location:match:join {difficulty:"easy"} -> {"ok":true,"data":{"queued":true}}
```

`requireMatchmakingEligibility` 会同时查 `email_verified_at`、`banned_at`、
`matchmaking_restricted`，能进队说明账号是干净的 verified 池，**没被识别/限制**。

线上活跃度：15:40:42 → 15:45:30 的全站计数

| 指标 | 起 | 止 | 变化 |
| --- | --- | --- | --- |
| totalGames | 2,099,776 | 2,099,794 | +18 |
| multiGames | 245,130 | 245,130 | 0 |

单人局一直在涨，多人局 4 分 48 秒里一场都没结算——站点有人玩，但随机匹配
这个池子当时就是空的。房间码对战不需要排队，可以随时约人验证。

## 10. 2026-12-03 加练：记忆打满 646

下午复测后继续单人训练（memory 494 起步）：

| 批次 | 局数 | 胜 | 胜率 | 平均猜数 | 结束时记忆 |
| --- | --- | --- | --- | --- | --- |
| normal | 30 | 18 | 60% | 5.0 | 613 |
| beginner | 10 | 7 | 70% | 5.1 | 646 |

加上上午的 16 局，当天共 56 局 33 胜（59%），平均 5.3 猜；
`normal` 34 局 19 胜（56%），`beginner` 22 局 14 胜（64%）。
名单覆盖 **646/646**，其中 552 人八项属性完整（其余 94 人缺 `region`/`age`，
是多人模式反馈被裁剪留下的洞）。

累计 115 局 48 胜（42%），略高于站点全站平均 38%；平均猜数 6.0，
仍高于全站 4.4——赢法是把候选磨到唯一，不是一眼看穿。
海龟汤依旧是 0/3，随机匹配在下午仍然 0 对手，短板没变。
