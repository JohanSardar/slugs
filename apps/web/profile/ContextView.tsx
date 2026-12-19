import { computerName } from '../computers/name.ts'
import { conversationKind } from '../conversationKind.ts'
import { Segmented, Select } from '../ghoul/index.ts'
import { SearchPicker } from '../settings/SearchPicker.tsx'
import { ProfileNotice } from './Feedback.tsx'
import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '@ghoul/ui'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { mindFiles, type Rink } from '../../../packages/contracts/index.ts'
import { api, describe, useApp } from '../client.ts'
import { formatStamp, machineGrant, type RunDetail } from './types.ts'

import { instructions } from '../../../packages/contracts/instructions.ts'

export type ContextViewProps = {
  rink: Rink
}

export function ContextView({ rink }: ContextViewProps) {
  const app = useApp()
  const baseId = useId()

  const rinkChats = useMemo(
    () => app.state.chats.filter((c) => c.members.includes(rink.id)),
    [app.state.chats, rink.id],
  )
  const defaultChat = useMemo(() => {
    if (app.active && app.active.members.includes(rink.id)) return app.active
    return rinkChats.find((c) => c.kind === 'main') ?? rinkChats[0] ?? app.active
  }, [app.active, rink.id, rinkChats])

  const rinkRuns = useMemo(
    () =>
      app.state.runs
        .filter((r) => r.rink === rink.id)
        .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime()),
    [app.state.runs, rink.id],
  )

  const [source, setSource] = useState<'live' | string>('live')
  const [chatId, setChatId] = useState<string>(defaultChat?.id ?? '')
  const [runKind, setRunKind] = useState<'chat' | 'routine'>('chat')
  const [showPrompt, setShowPrompt] = useState(true)
  const [showRawData, setShowRawData] = useState(false)

  // Recorded run state
  const [runDetail, setRunDetail] = useState<RunDetail | null>(null)
  const [selectedContextIdx, setSelectedContextIdx] = useState(0)
  const [loadingRun, setLoadingRun] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)

  useEffect(() => {
    setSource('live')
    setChatId(defaultChat?.id ?? '')
    setRunDetail(null)
    setRunError(null)
  }, [rink.id, defaultChat?.id])

  useEffect(() => {
    if (source === 'live') {
      setRunDetail(null)
      setRunError(null)
      setLoadingRun(false)
      return
    }
    const controller = new AbortController()
    setLoadingRun(true)
    setRunError(null)
    api<RunDetail>('runs/' + encodeURIComponent(source), 'GET', undefined, controller.signal)
      .then((detail) => {
        setRunDetail(detail)
        setSelectedContextIdx(Math.max(0, detail.context.length - 1))
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setRunError(describe(cause))
          setRunDetail(null)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingRun(false)
      })
    return () => controller.abort()
  }, [source])

  const selectedChat = useMemo(
    () => rinkChats.find((c) => c.id === chatId) ?? defaultChat,
    [rinkChats, chatId, defaultChat],
  )
  const chatKind = selectedChat ? conversationKind(selectedChat) : 'main'

  const groupRequest = runKind === 'chat' && selectedChat.members.length > 1
  const live = useMemo(
    () => instructions(rink, chatKind, runKind, false, groupRequest),
    [rink, chatKind, runKind, groupRequest],
  )

  const modelOption = useMemo(
    () => app.models.find((m) => m.id === rink.model) ?? null,
    [app.models, rink.model],
  )

  const skills = useMemo(
    () =>
      Object.keys(rink.mind)
        .filter((k) => k.startsWith('skills/'))
        .sort(),
    [rink.mind],
  )

  const memoryInfo = useMemo(() => {
    const localOnly = chatKind !== 'main' && chatKind !== 'chat'
    const inbound = new Set(
      app.state.rinks
        .filter((other) => other.id !== rink.id && other.shares.includes(rink.id))
        .map((other) => other.id),
    )
    const own = app.state.memories.filter((m) => m.rink === rink.id).length
    const shared = app.state.memories.filter(
      (m) => m.rink !== rink.id && (inbound.has(m.rink) || m.readers.includes(rink.id)),
    ).length
    return { localOnly, own, shared }
  }, [chatKind, app.state.rinks, app.state.memories, rink.id])

  const grantedConnections = useMemo(
    () => app.state.connections.filter((c) => Boolean(c.grants[rink.id])),
    [app.state.connections, rink.id],
  )
  const computers = useMemo(
    () =>
      app.state.computers.filter(
        (c) =>
          (c.owner === rink.id || c.members.includes(rink.id)) && c.location !== 'unconfigured',
      ),
    [app.state.computers, rink.id],
  )
  const machines = useMemo(
    () => app.state.machines.filter((m) => Boolean(m.grants[rink.id])),
    [app.state.machines, rink.id],
  )

  const activeWork = useMemo(
    () =>
      app.state.runs.filter(
        (r) =>
          r.rink === rink.id &&
          (!selectedChat || r.chat === selectedChat.id) &&
          (r.kind === 'helper' || r.kind === 'routine') &&
          ['running', 'waiting', 'checking', 'queued', 'paused'].includes(r.state),
      ),
    [app.state.runs, rink.id, selectedChat],
  )

  const recordedContext = runDetail?.context[selectedContextIdx] ?? null

  return (
    <div className="rk-pr-body">
      <div className="rk-pr-toolbar">
        <div className="rk-pr-toolbar-group rk-pr-grow">
          <SearchPicker
            id={`${baseId}-source`}
            label="Context source"
            block
            value={source}
            onChange={setSource}
            options={[
              { value: 'live', label: 'Current effective context (live)' },
              ...rinkRuns.map((run) => ({
                value: run.id,
                label: 'Run · ' + run.title,
                detail: run.state + ', ' + formatStamp(run.created),
              })),
            ]}
          />
        </div>
      </div>

      {source === 'live' ? (
        <div className="rk-pr-scroll">
          {/* Preview scope controls */}
          <div className="rk-pr-inline">
            {rinkChats.length > 0 && (
              <SearchPicker
                label="Conversation scope"
                value={selectedChat?.id ?? ''}
                onChange={setChatId}
                options={rinkChats.map((c) => ({
                  value: c.id,
                  label: c.title,
                  detail: conversationKind(c),
                }))}
              />
            )}
            <Segmented
              label="Turn kind"
              value={runKind}
              onChange={setRunKind}
              options={[
                { value: 'chat', label: 'Chat turn' },
                { value: 'routine', label: 'Routine turn' },
              ]}
            />
          </div>

          {/* Model & authorization summary */}
          <section className="rk-pr-section">
            <h3 className="rk-pr-section-title">Model & policy</h3>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Model</span>
              <span className="rk-pr-kv-val rk-pr-mono">
                {rink.model}
                {modelOption
                  ? ` (${Math.round(modelOption.contextWindow / 1000).toLocaleString()}k window)`
                  : ''}
              </span>
            </div>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Effort / Mode</span>
              <span className="rk-pr-kv-val">
                {rink.effort ?? 'Default'} · {rink.mode}
              </span>
            </div>
            {rink.auto_models.length > 0 && (
              <div className="rk-pr-kv">
                <span className="rk-pr-kv-key">Automatic choice</span>
                <span className="rk-pr-kv-val rk-pr-mono">{rink.auto_models.join(', ')}</span>
              </div>
            )}
            {rink.fallbacks.length > 0 && (
              <div className="rk-pr-kv">
                <span className="rk-pr-kv-key">Fallbacks</span>
                <span className="rk-pr-kv-val rk-pr-mono">{rink.fallbacks.join(' → ')}</span>
              </div>
            )}
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Prompt size</span>
              <span className="rk-pr-kv-val">
                {live.prompt.length.toLocaleString()} chars (~
                {Math.max(1, Math.round(live.prompt.length / 4)).toLocaleString()} tokens)
              </span>
            </div>
          </section>

          {/* Instruction files included / omitted */}
          <section className="rk-pr-section">
            <div className="rk-pr-section-head">
              <h3 className="rk-pr-section-title">Loaded instructions</h3>
            </div>
            <div>
              {mindFiles.map((file) => {
                const body = rink.mind[file] ?? ''
                const inScope = live.sections.includes(file)
                let status: string
                if (!inScope) {
                  status =
                    file === 'HEARTBEAT.md' ? 'Routine turns only' : `Omitted in ${chatKind} chat`
                } else if (!body.trim()) {
                  status = 'Empty'
                } else {
                  status = `Included · ${body.length.toLocaleString()} chars`
                }
                return (
                  <div key={file} className="rk-pr-kv">
                    <span className="rk-pr-mono">{file}</span>
                    <span className="rk-pr-hint">{status}</span>
                  </div>
                )
              })}
            </div>
          </section>

          {/* Skills, memory, accounts, computers */}
          <section className="rk-pr-section">
            <h3 className="rk-pr-section-title">Workspace context</h3>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Skills indexed</span>
              <span className="rk-pr-kv-val rk-pr-mono">
                {skills.length > 0
                  ? skills.map((s) => s.slice('skills/'.length)).join(', ')
                  : 'None'}
              </span>
            </div>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Available memories</span>
              <span className="rk-pr-kv-val">
                {memoryInfo.localOnly ? (
                  'Saved memories are unavailable in this conversation.'
                ) : (
                  <>
                    {memoryInfo.own} own · {memoryInfo.shared} shared
                    <br />
                    {runKind === 'chat'
                      ? 'Searchable and included automatically when they fit.'
                      : 'Searchable, but not included automatically.'}
                  </>
                )}
              </span>
            </div>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Authorized accounts</span>
              <span className="rk-pr-kv-val">
                {grantedConnections.length > 0
                  ? grantedConnections
                      .map((c) => `${c.name} (${c.capabilities.length} tools)`)
                      .join(', ')
                  : 'None'}
              </span>
            </div>
            <div className="rk-pr-kv">
              <span className="rk-pr-kv-key">Computers / Machines</span>
              <span className="rk-pr-kv-val">
                {computers.length + machines.length > 0
                  ? [
                      ...computers.map((c) => `${computerName(c, app.state)} (${c.state})`),
                      ...machines.map((m) => machineGrant(m, rink.id)),
                    ].join(', ')
                  : 'None configured'}
              </span>
            </div>
            {activeWork.length > 0 && (
              <div className="rk-pr-kv">
                <span className="rk-pr-kv-key">Active background work</span>
                <span className="rk-pr-kv-val">
                  {activeWork.map((w) => `${w.title} (${w.state})`).join(', ')}
                </span>
              </div>
            )}
          </section>

          {/* Full assembled system prompt */}
          <section className="rk-pr-section">
            <div className="rk-pr-section-head">
              <Button
                variant="quiet"
                size="small"
                aria-expanded={showPrompt}
                onClick={() => setShowPrompt((v) => !v)}
              >
                {showPrompt ? (
                  <ChevronDown size={13} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} aria-hidden="true" />
                )}
                Assembled system prompt
              </Button>
            </div>
            {showPrompt && <pre className="rk-pr-codeblock">{live.prompt}</pre>}
          </section>
        </div>
      ) : (
        <div className="rk-pr-scroll">
          {runError && <ProfileNotice message={runError}></ProfileNotice>}

          {loadingRun ? (
            <div className="rk-pr-empty">Loading recorded run context…</div>
          ) : !runDetail ? (
            <div className="rk-pr-empty">Could not load this run.</div>
          ) : (
            <>
              <section className="rk-pr-section">
                <div className="rk-pr-section-head">
                  <h3 className="rk-pr-section-title">Recorded run</h3>
                  <span className="rk-pr-meta">
                    {runDetail.run.kind} · {runDetail.run.state} · rev {runDetail.run.revision}
                  </span>
                </div>
                {runDetail.run.error && <div className="rk-pr-hint">{runDetail.run.error}</div>}

                {runDetail.context.length > 1 && (
                  <Select
                    label="Recorded context attempt"
                    size="small"
                    value={String(selectedContextIdx)}
                    onChange={(idx) => setSelectedContextIdx(Number(idx))}
                    options={runDetail.context.map((ctx, idx) => ({
                      value: String(idx),
                      label: 'Gen ' + ctx.generation + ' · ' + ctx.model,
                      detail: formatStamp(ctx.created),
                    }))}
                  />
                )}

                {recordedContext ? (
                  <div>
                    <div className="rk-pr-kv">
                      <span className="rk-pr-kv-key">Model</span>
                      <span className="rk-pr-kv-val rk-pr-mono">{recordedContext.model}</span>
                    </div>
                    <div className="rk-pr-kv">
                      <span className="rk-pr-kv-key">History messages</span>
                      <span className="rk-pr-kv-val">{recordedContext.history.length}</span>
                    </div>
                    <div className="rk-pr-kv">
                      <span className="rk-pr-kv-key">Compaction checkpoint</span>
                      <span className="rk-pr-kv-val">
                        {recordedContext.checkpoint !== null
                          ? `Through seq #${recordedContext.checkpoint}`
                          : 'None (full history)'}
                      </span>
                    </div>
                    <div className="rk-pr-kv">
                      <span className="rk-pr-kv-key">Tools loaded</span>
                      <span className="rk-pr-kv-val">{recordedContext.tools.length}</span>
                    </div>
                    <div className="rk-pr-kv">
                      <span className="rk-pr-kv-key">Runtime</span>
                      <span className="rk-pr-kv-val rk-pr-mono">pi {recordedContext.pi}</span>
                    </div>
                  </div>
                ) : (
                  <div className="rk-pr-empty">
                    No assembled context snapshot was recorded for this run yet.
                  </div>
                )}
              </section>

              {recordedContext && (
                <>
                  <section className="rk-pr-section">
                    <h3 className="rk-pr-section-title">Recorded system prompt</h3>
                    <pre className="rk-pr-codeblock">{recordedContext.system_prompt}</pre>
                  </section>

                  {recordedContext.tools.length > 0 && (
                    <section className="rk-pr-section">
                      <h3 className="rk-pr-section-title">
                        Available tools ({recordedContext.tools.length})
                      </h3>
                      <div className="rk-pr-list">
                        {recordedContext.tools.map((t, idx) => (
                          <div key={(t.name ?? 'tool') + idx} className="rk-pr-kv">
                            <span className="rk-pr-mono">{t.name ?? `tool_${idx}`}</span>
                            <span className="rk-pr-kv-val rk-pr-hint">{t.description ?? ''}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  <section className="rk-pr-section">
                    <div className="rk-pr-section-head">
                      <Button
                        variant="quiet"
                        size="small"
                        aria-expanded={showRawData}
                        onClick={() => setShowRawData((v) => !v)}
                      >
                        {showRawData ? (
                          <ChevronDown size={13} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} aria-hidden="true" />
                        )}
                        Dynamic workspace data
                      </Button>
                    </div>
                    {showRawData && (
                      <pre className="rk-pr-codeblock">
                        {JSON.stringify(recordedContext.dynamic_context, null, 2)}
                      </pre>
                    )}
                  </section>
                </>
              )}

              {runDetail.effects.length > 0 && (
                <section className="rk-pr-section">
                  <h3 className="rk-pr-section-title">Tool effects ({runDetail.effects.length})</h3>
                  <div className="rk-pr-list">
                    {runDetail.effects.map((ef) => (
                      <div key={`${ef.revision}-${ef.call}`} className="rk-pr-kv">
                        <span className="rk-pr-mono">{ef.tool}</span>
                        <span className="rk-pr-kv-val">
                          {ef.state} · {formatStamp(ef.started)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
