# 免费云托管部署步骤（以 Render 为例）

这份说明对应桌面上的 **位置共享-免费云托管部署包.zip**。解压后应看到：

```
server.js
package.json
public/            （查看端网页）
Dockerfile
render.yaml
.gitignore
```

> 只需要这些文件。**不要上传** `toolchain/`、`android/`、`dist/`、`*.keystore`、`*.apk`、截图和日志。

---

## 第 1 步：准备 GitHub 账号并上传代码

1. 打开 <https://github.com>，注册 / 登录。
2. 右上角 **+ → New repository**，仓库名填 `locshare`，选 Public 或 Private 都可以，点 **Create repository**。
3. 在新仓库页面选 **Add file → Upload files**，把上面的文件和 `public` 文件夹一起拖进去（也可以用 GitHub Desktop 上传），点 **Commit changes**。
4. 确认仓库根目录能看到 `package.json`、`server.js` 和 `public/`。

> 这一步只是为了把代码交给 Render；GitHub 本身不运行这个服务。

## 第 2 步：注册 Render 并创建 Web Service

1. 打开 <https://render.com>，注册账号（直接用 GitHub 登录最方便）。
2. 在 Dashboard 点 **New + → Web Service**。
3. 选择 **Git Provider → GitHub**，授权后选中刚才的 `locshare` 仓库。
4. 填写：
   - **Name**：随意，例如 `locshare`
   - **Region**：`Singapore`（国内访问延迟较低）
   - **Branch**：`main`
   - **Root Directory**：留空
   - **Runtime**：`Node`
   - **Build Command**：留空（本项目没有依赖，不需要构建）
   - **Start Command**：`node server.js`
   - **Instance Type**：选 **Free**
5. **Create Web Service**，等 1–2 分钟变为 **Live**。
6. 页面上方会显示你的固定地址，例如：

   ```
   https://locshare-xxxx.onrender.com
   ```

   浏览器访问 `https://locshare-xxxx.onrender.com/api/health`，应该看到：

   ```json
   {"ok":true,"rooms":0,"time":...}
   ```

## 第 3 步：把地址填进手机 App

- App 的“服务器地址”填 `https://locshare-xxxx.onrender.com`，房间码照旧。
- 查看链接改成：

  ```
  https://locshare-xxxx.onrender.com/#/view?room=房间码
  ```

旧的临时地址可以不再使用。App 代码不需要改。

---

## 需要知道的事

- **免费实例会休眠**：15 分钟没有请求就会休眠，下一次请求约需 1 分钟唤醒，期间浏览器会显示加载页。你在共享时 App 每 10 秒上报一次，会保持唤醒；停止共享后过一会儿就休眠，这是正常的。
- **重启会丢数据**：免费层没有持久磁盘，重新部署或休眠重启后房间数据会清空；App 下一次上报会自动重建房间。
- **数据只在内存里**：现在的服务端用内存保存房间（`data/rooms.json` 只是尽力保存）；要长期保存轨迹需要加数据库。
- **绑卡问题**：Render 的免费 Web Service 通常不收费，但 2026 年底有用户反馈注册/开通时可能要求绑定信用卡做验证。**如果注册页要求绑卡而你没有，就不要勉强去找别人的卡**，改用下面的备选。
- **不要选 Zeabur**：官网已公告 2026-12-31 停止运营（部分服务 12 月 1 日起停止），现在不要再往上面部署。
- **价格/政策会变**：以平台当时的官方 Pricing 页为准。

## 如果 Render 要绑卡，或者用不了

1. **Koyeb**（<https://www.koyeb.com>）：有每月约 5.5 美元的免费额度，但部分用户反馈需要绑卡、且要求每 14 天登录一次，适合作为备选。
2. **国内云厂商的免费试用 / 新人免费额度**（腾讯云 CloudBase、阿里云函数计算等）：用手机号 + 实名认证就能注册，通常只有 1–3 个月免费，需注意自动续费；需要把项目改成对应的部署形态，操作比 Render 复杂。
3. **手机 / 电脑自己当服务器**：安卓用 Termux 跑 `node server.js`，再用 `ssh -T -R 80:127.0.0.1:3000 nokey@localhost.run` 暴露成 HTTPS（免费，但设备必须一直开着，URL 可能变化）。适合临时使用。
4. **GitHub Student Developer Pack**：如果有学生身份，可以申请学生包，里面常有云服务抵扣金；但各服务商是否仍要绑卡需要逐项确认。
5. **便宜 VPS**：如果只是不想折腾、预算允许，阿里云/腾讯云轻量服务器约十几到几十元一个月，稳定、无休眠、可绑域名；国内机房域名需备案。

## 常见问题

**Q：Render 地址能直接给另一台手机浏览器打开吗？**
可以，前提是服务已唤醒。免费层第一次打开可能要等几十秒。

**Q：App 里填 `http://` 可以吗？**
App 会自动改成 `https://`；Render 提供的就是 HTTPS，直接填它的地址即可。

**Q：我改代码后怎么更新？**
在 GitHub 仓库提交新文件，Render 会自动重新部署（默认开启 Auto-Deploy）。

**Q：数据安全吗？**
房间码就是唯一凭证，知道房间码的人都能看；请只发给信任的人。Render 是第三方平台，位置数据会经过它，敏感场景请自建服务器。
