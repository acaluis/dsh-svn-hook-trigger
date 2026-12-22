export const name = 'svn-hook-trigger'
export const inject = ['webServer', 'workflowOrchestrator']

const MAX_BODY_BYTES = 1024 * 1024

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', chunk => {
      raw += chunk
      if (raw.length > MAX_BODY_BYTES) {
        reject(new Error('payload too large'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (e) {
        reject(new Error('invalid json'))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(obj))
}

function checkAuth(req, expected) {
  if (!expected) return false
  const headerToken = req.headers['x-svn-hook-token']
  const auth = req.headers['authorization'] || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  return headerToken === expected || bearer === expected
}

function fmtList(items, limit = 200) {
  if (!Array.isArray(items) || items.length === 0) return '无'
  const lines = items.slice(0, limit).map(x => `- ${x}`)
  if (items.length > limit) lines.push(`... 其余 ${items.length - limit} 个未列出`)
  return lines.join('\n')
}

function buildPlaceholders(data) {
  return {
    '{{repo_url}}': data.repoUrl,
    '{repo_url}': data.repoUrl,
    '{{repo}}': data.repoUrl,
    '{repo}': data.repoUrl,
    '{{revision}}': String(data.revision),
    '{revision}': String(data.revision),
    '{{author}}': data.author,
    '{author}': data.author,
    '{{workflowId}}': data.workflowId,
    '{workflowId}': data.workflowId,
    '{{changed_summary}}': data.changedSummary,
    '{changed_summary}': data.changedSummary,
    '{{changed_added}}': fmtList(data.added),
    '{changed_added}': fmtList(data.added),
    '{{changed_updated}}': fmtList(data.updated),
    '{changed_updated}': fmtList(data.updated),
    '{{changed_deleted}}': fmtList(data.deleted),
    '{changed_deleted}': fmtList(data.deleted),
  }
}

function renderPrompt(template, data) {
  const placeholders = buildPlaceholders(data)
  let out = template
  Object.keys(placeholders)
    .sort((a, b) => b.length - a.length)
    .forEach(k => {
      out = out.split(k).join(placeholders[k])
    })
  return out
}

function buildContextBlock(data) {
  return (
    `\n\n[SVN Hook 注入上下文]\n` +
    `仓库地址: ${data.repoUrl}\n` +
    `修订版本: ${data.revision}\n` +
    `提交者: ${data.author}\n` +
    `变更摘要: ${data.changedSummary}\n` +
    `新增:\n${fmtList(data.added)}\n` +
    `修改:\n${fmtList(data.updated)}\n` +
    `删除:\n${fmtList(data.deleted)}\n`
  )
}

function resolveConfig(config = {}) {
  return {
    svnHookToken: config.svnHookToken || process.env.SVN_HOOK_TOKEN || '',
    defaultWorkflowId: config.workflowId || process.env.DSH_WORKFLOW_ID || '',
  }
}

async function triggerWorkflow(ctx, data) {
  console.log(
    `[svn-hook-trigger] workflow=${data.workflowId} rev=${data.revision}`,
  )

  const wf = await ctx.workflowOrchestrator.getWorkflow(data.workflowId)
  if (!wf) {
    throw new Error(`workflow not found: ${data.workflowId}`)
  }

  let matched = 0
  for (const node of wf.nodes || []) {
    if (node.type !== 'task') continue
    if (!node.task || typeof node.task.prompt !== 'string') continue

    const before = node.task.prompt
    const after = renderPrompt(before, data)
    if (after !== before) {
      node.task.prompt = after
      matched++
    }
  }

  if (matched === 0) {
    const firstTask = (wf.nodes || []).find(n => n.type === 'task' && n.task)
    if (firstTask) {
      firstTask.task.prompt =
        (firstTask.task.prompt || '') + buildContextBlock(data)
      matched = 1
    }
  }

  console.log(
    `[svn-hook-trigger] prompt injection: workflow=${data.workflowId} rev=${data.revision} matched_nodes=${matched}`,
  )

  const { run } = await ctx.workflowOrchestrator.run({
    workflowId: data.workflowId,
    workflow: wf,
  })

  console.log(
    `[svn-hook-trigger] triggered workflow=${data.workflowId} rev=${data.revision} run=${run.id}`,
  )
}

export function apply(ctx, config = {}) {
  if (!resolveConfig(config).svnHookToken) {
    ctx.logger?.warn?.(
      'svn-hook-trigger: SVN_HOOK_TOKEN is not set; /svn-hook/trigger will reject every request',
    )
  }

  const register = () => {
    const disposers = []

    disposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path: '/svn-hook/health',
        auth: 'anonymous',
        handler: (req, res) => {
          sendJson(res, 200, {
            ok: true,
            name: 'dsh-svn-hook-trigger',
            version: '0.3.0',
          })
        },
      }),
    )

    disposers.push(
      ctx.webServer.register({
        kind: 'exact',
        path: '/svn-hook/trigger',
        // DSH's browser authentication cannot be used by an SVN server, so
        // this route validates its own SVN_HOOK_TOKEN instead.
        auth: 'anonymous',
        handler: async (req, res) => {
          try {
            const cfg = resolveConfig(config)

            if (!cfg.svnHookToken) {
              sendJson(res, 503, { ok: false, error: 'SVN_HOOK_TOKEN is not configured' })
              return
            }

            if (!checkAuth(req, cfg.svnHookToken)) {
              sendJson(res, 401, { ok: false, error: 'unauthorized' })
              return
            }

            let payload
            try {
              payload = await readJsonBody(req)
            } catch (e) {
              const msg = e.message === 'payload too large' ? e.message : 'invalid json'
              sendJson(res, msg === 'invalid json' ? 400 : 413, {
                ok: false,
                error: msg,
              })
              return
            }

            const workflowId = payload.workflowId || cfg.defaultWorkflowId
            const repoUrl = payload.repo_url || payload.repo
            const revision = payload.revision
            const author = payload.author || 'unknown'
            const changed = payload.changed || {}
            const added = Array.isArray(changed.added) ? changed.added : []
            const updated = Array.isArray(changed.updated) ? changed.updated : []
            const deleted = Array.isArray(changed.deleted) ? changed.deleted : []

            if (!workflowId || !repoUrl || !revision) {
              sendJson(res, 400, {
                ok: false,
                error: 'missing required fields: workflowId, repo_url, revision',
              })
              return
            }

            const changedSummary = `新增 ${added.length}，修改 ${updated.length}，删除 ${deleted.length}`

            sendJson(res, 202, {
              ok: true,
              accepted: true,
              workflowId,
              revision: String(revision),
            })

            setImmediate(() => {
              triggerWorkflow(ctx, {
                workflowId,
                repoUrl,
                revision,
                author,
                added,
                updated,
                deleted,
                changedSummary,
              }).catch(err => {
                console.error(
                  '[svn-hook-trigger] background error:',
                  err?.stack || err,
                )
              })
            })
          } catch (e) {
            console.error('[svn-hook-trigger] handler error:', e)
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: 'internal error' })
            }
          }
        },
      }),
    )

    return () => {
      for (const d of disposers) {
        try {
          if (typeof d === 'function') d()
        } catch (e) {
          console.warn('[svn-hook-trigger] dispose error:', e)
        }
      }
    }
  }

  ctx.effect(register, 'svn-hook-trigger:routes')
}
