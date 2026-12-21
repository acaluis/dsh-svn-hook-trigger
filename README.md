# dsh-svn-hook-trigger

接收 SVN post-commit HTTP 请求，把 repo_url、revision、author、变更列表注入
`dsh-workflow-orchestrator` 节点提示词，并触发指定工作流。

## 端点

- `GET  /svn-hook/health`
- `POST /svn-hook/trigger`

## 认证

请求必须携带：

- `x-svn-hook-token: <SVN_HOOK_TOKEN>`，或
- `Authorization: Bearer <SVN_HOOK_TOKEN>`

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `SVN_HOOK_TOKEN` | 校验 SVN 钩子请求的 token |
| `DSH_API_TOKEN` | 调用内部 `/workflow-orchestrator/api/*` 用的 Bearer |
| `DSH_WORKFLOW_ID` | 默认工作流 ID，请求体未传时使用 |
| `DSH_BASE_URL` | 插件内部访问 DSH 的地址，例如 `http://192.168.52.129:3080` |

## 请求体

```json
{
  "workflowId": "wf-7e7cb822",
  "repo_url": "svn://svn-host/myrepo",
  "revision": "12345",
  "author": "ciengine",
  "changed": {
    "added": ["trunk/new.c"],
    "updated": ["trunk/main.c"],
    "deleted": ["trunk/old.c"]
  }
}