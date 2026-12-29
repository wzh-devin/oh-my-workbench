# 你好，工作台

输入名字，页面向同源地址 `GET /api/hello?name=小明` 发起请求。Node.js 服务返回 `{"message":"你好，小明！"}`。示例不保存数据，也不读取用户身份。

## 本地运行

在本目录使用 Node.js 22.23.4 运行以下命令，无需安装依赖。

```sh
node service/server.mjs --dev
```

打开 [本地页面](http://127.0.0.1:8080/)。也可以用 `PORT=8090 node service/server.mjs --dev` 指定端口。开发模式仅监听本机，直接提供 [首页](site/index.html) 和 [接口](service/server.mjs)。

## 用工作台构建

在工作台仓库根目录运行以下命令，需要 Docker、Go 和 pnpm。

```sh
pnpm app:build -out .secrets/hello -registry registry.example.com/app contracts/application/fullstack
```

平台从 [omw.json](omw.json) 读取应用标识、菜单、端口和就绪路径。示例使用 [service/Dockerfile](service/Dockerfile) 和仓库根上下文，因而可以同时复制 `service/server.mjs` 和 `site/index.html`。两个目录名都可由开发者选择。使用根目录的 Dockerfile 和默认上下文时可省略整个 `build`。

镜像提供首页、`/api/hello` 和 `/health`，监听平台注入的 `PORT`。平台写入 `.secrets/hello/hello.zip`（只含发布清单）和 `hello.json`（安装编号、版本和 ZIP 摘要）。本例无需环境变量或网络出口。

命令仅在本机构建。外部分发时，将示例仓库前缀换成实际批准的仓库，推送同一摘要的镜像并确认节点能使用它，再从应用管理上传 ZIP。详见[部署协议](../README.md)。
