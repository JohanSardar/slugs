import type { Decision } from '../../../packages/contracts/index.ts'
import type { RinkProposal } from '../../../packages/contracts/teach.ts'
import { useApp } from '../client.ts'
import { Mark } from '../Mark.tsx'
import { Fold } from './shared.tsx'

export function RinkReview({ decision, label }: { decision: Decision; label: string }) {
  const { models, state } = useApp()
  const proposal = decision.action as RinkProposal
  const { subject, files, rename } = proposal
  const model = subject.kind === 'new' && models.find((m) => m.id === subject.model)
  const copies = state.decisions.filter((d) => {
    if (d.run !== decision.run || d.revision !== decision.revision || d.action?.target !== 'rink')
      return false
    const other = (d.action as RinkProposal).subject
    return other.kind === 'new' && subject.kind === 'new' && other.name === subject.name
  })
  const changed =
    !decision.resolved &&
    subject.kind === 'edit' &&
    state.rinks.find((r) => r.id === subject.id)?.revision !== subject.revision
  return (
    <div className="act-rink">
      <h3 id={label}>
        <Mark rink={subject} size={19} decorative />
        <strong>
          {subject.kind === 'new' ? 'Create' : 'Update'} <bdi>{subject.name}</bdi>?
          {copies.length > 1 && (
            <small>
              {' '}
              · Request {copies.findIndex((d) => d.id === decision.id) + 1} of {copies.length}
            </small>
          )}
        </strong>
        {subject.kind === 'edit' && <small>r{subject.revision}</small>}
      </h3>
      {changed && <p role="alert">This Rink has changed. This draft can no longer be applied.</p>}
      {subject.kind === 'new' && (
        <>
          {copies.length > 1 && <p>Each approval creates a separate Rink with this name.</p>}
          <p>
            Model · {model ? model.name + ' (' + model.provider + ')' : subject.model} · Auto mode
          </p>
          <p className="act-note">
            Starts without accounts, connected Computers, contacts or shared memory.
          </p>
        </>
      )}
      {rename && (
        <p>
          Rename <bdi>{subject.name}</bdi> to{' '}
          <strong>
            <bdi>{rename}</bdi>
          </strong>
        </p>
      )}
      {files.length > 0 && (
        <p className="act-note">These files are available across chats, including groups.</p>
      )}
      {files.map(({ file, before, after, mode }) => (
        <section key={file}>
          <strong>
            {before === undefined ? 'Add' : mode === 'append' ? 'Append to' : 'Replace all of'}{' '}
            <bdi>{file}</bdi>
          </strong>
          {before !== undefined && (
            <>
              <p className="act-note">Before</p>
              <p className="act-prompt" dir="auto">
                {before || <em>Empty file</em>}
              </p>
              <p className="act-note">After</p>
            </>
          )}
          <p className="act-prompt" dir="auto">
            {after || <em>Empty file</em>}
          </p>
        </section>
      ))}
      <Fold name="Exact action">
        <pre>{JSON.stringify(proposal, null, 2)}</pre>
      </Fold>
    </div>
  )
}
