# UCloud Global $1 活动预约

活动页在 `/`，运营后台在 `/admin`。访客可以填写邮箱，或在启用 Google 后通过 Google 账户预约。每个规范化邮箱对应一条记录。后台提供总预约、今天新增、每日趋势、首次预约渠道、预约明细和 CSV 导出。统计使用香港时间（UTC+8）。

页面保留活动附件中的促销介绍和盲盒试玩。限量 900 份指正式购买名额，预约数据独立统计。开售时间通过 `SALE_START` 配置，留空会显示“以活动通知为准”。付款、正式盲盒抽取、云账号注册和活动邮件群发由活动运营流程承接，后台可导出收件人名单。

## 本地运行

需要 Node.js 22.13 或更新版本，无第三方运行时依赖。

1. 将 `.env.example` 复制为 `.env`。
2. 生成会话密钥，写入 `SESSION_SECRET`。

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

3. 生成管理密码哈希并写入 `ADMIN_PASSWORD_HASH`。下面的 Bash 命令从终端读取密码。

   ```bash
   read -rsp 'Admin password: ' ONE_ADMIN_PASSWORD; printf '\n'
   printf '%s' "$ONE_ADMIN_PASSWORD" | node -e 'const {readFileSync}=require("node:fs"),{randomBytes,scryptSync}=require("node:crypto");const salt=randomBytes(16);console.log(salt.toString("hex")+":"+scryptSync(readFileSync(0),salt,64).toString("hex"))'
   unset ONE_ADMIN_PASSWORD
   ```

4. 运行 `npm start`，访问 `http://localhost:3000`。

## 香港云主机部署

使用 UCloud CLI 在香港区（`hk`）配置 Ubuntu 24.04 UHost 和 EIP。HTTP/HTTPS 需开放 80/443，SSH 使用密钥。将此仓库的代码及单独的生产环境配置传到目标主机。在一台专用主机上执行以下命令，部署脚本会配置 Docker、Caddy、systemd 和每日 SQLite 备份。

```bash
sudo bash deploy/install.sh /path/to/app.env one.ucloud-global.com <EIP>
```

生产环境配置以 `.env.example` 为参考，将 `PUBLIC_ORIGIN` 设为 `https://one.ucloud-global.com`，`LISTEN_HOST` 设为 `0.0.0.0`，`DB_PATH` 设为 `/data/campaign.sqlite`，并设置 `TRUST_PROXY=1`。应用端口仅绑定主机的回环地址，Caddy 写入真实客户端 IP。

给 `one.ucloud-global.com` 添加指向 EIP 的 A 记录后，Caddy 会申请并续期 HTTPS 证书。域名切换前可以将 `CAMPAIGN_IP` 设为 EIP，Caddy 会为该 IP 申请并续期短期公信证书，提供邮箱预约和后台访问。Google OAuth 使用正式域名。留空时，公网 IP 仅提供 HTTP 页面预览和公开人数。

应用配置位于 `/etc/ucloud-one-campaign/app.env`。修改配置后运行 `sudo systemctl restart ucloud-one-campaign`。数据库位于 `/var/lib/ucloud-one-campaign/data/campaign.sqlite`，每日备份保留在同机 `/var/lib/ucloud-one-campaign/backups/`，约 14 天。部署更新保留数据目录。复制 SQLite 数据库时使用在线备份文件，或先停止服务。

## 启用 Google 预约

在组织的 Google Cloud 项目中完成 OAuth 同意屏幕配置，创建 Web application 客户端，添加授权重定向 URI `https://one.ucloud-global.com/auth/google/callback`。使用测试模式时，应先添加测试账户。将 Client ID 和 Client Secret 写入主机上的 `GOOGLE_CLIENT_ID` 和 `GOOGLE_CLIENT_SECRET` 并重启。两个值均配置后，正式 HTTPS 活动页会显示 Google 入口。授权仅请求 `openid email`，并验证 Google ID token 中的邮箱和身份声明。

参考 [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)。
