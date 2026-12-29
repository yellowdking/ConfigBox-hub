# ConfigBox Hub

[![CI & Docker Release](https://github.com/yellowdking/ConfigBox-hub/actions/workflows/ci-release.yml/badge.svg)](https://github.com/yellowdking/ConfigBox-hub/actions/workflows/ci-release.yml)

轻量级多用户零知识 Docker Clash / Mihomo 配置与订阅工作台。

## Docker Compose 部署

```yaml
services:
  configbox-hub:
    image: bbplin/configbox-hub:latest
    container_name: configbox-hub
    restart: unless-stopped
    ports:
      - "17890:17890"
    volumes:
      - /opt/configbox:/data
```

启动与升级：

```bash
docker compose up -d
docker compose pull && docker compose up -d
```

- Web 工作台：`http://<服务器IP>:17890`（建议通过反向代理挂载 HTTPS 域名以启用 Passkey）
- 订阅地址：登录工作台后在「配置」页查看与管理（每用户独立随机令牌，支持启停与重置）

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CONFIGBOX_HOST` | `0.0.0.0` | HTTP 监听地址 |
| `CONFIGBOX_PORT` | `17890` | Web UI 与订阅服务端口 |
| `CONFIGBOX_DATA_DIR` | `/data` | SQLite 与加密库持久化目录 |
| `CONFIGBOX_PUBLIC_ORIGIN` | 自动识别 | 可选，显式指定 HTTPS 站点地址（用于 Passkey） |

## 核心功能

- **多用户独立加密库**：首位注册用户自动成为管理员；节点与配置按用户独立加密落盘，管理员无法读取他人配置。
- **认证与恢复**：支持密码、TOTP 两步验证 + 备用码、HTTPS 域名下 Passkey 登录，以及一次性恢复密钥。
- **配置工作台与克隆**：四步编排工作台、自定义规则管理、一键克隆配置并重选节点。
- **加密订阅分发**：每用户独立高熵订阅地址，支持独立开启/关闭与一键重置链接。
- **站内加密推送**：按用户名端到端加密推送配置或节点，管理员可控制全局推送、单用户推送白名单与注册通道。

## 项目结构

```text
ConfigBox-hub/
├── src/            # React + TypeScript + Tailwind Web UI
├── server/         # Rust Axum 多用户加密服务端 + Go Mihomo 测速核心
├── Dockerfile      # 多架构镜像构建（linux/amd64, linux/arm64）
└── docker-compose.yml
```
