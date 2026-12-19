import { z } from 'zod'
import { graphCatalog, invokeGraph } from './graph.ts'
import { driveUpload, sendDrive } from './drive-upload.ts'
import type { Capability, Connection, Transfers } from './index.ts'
import { authenticationError, ConnectorError, send } from './http.ts'
import {
  attachment,
  download,
  gmail,
  mail,
  post,
  type GoogleTarget,
  receiveAttachment,
  receiveDrive,
  sendMail,
  type Request,
} from './google-files.ts'

type Provider = Exclude<Connection['kind'], 'mcp' | 'webdav'>
type Operation = Capability & {
  provider: Provider
  run: (
    args: unknown,
    request: Request,
    files?: Transfers,
    target?: GoogleTarget,
  ) => Promise<unknown>
}
const operations: Operation[] = []
function register<S extends z.ZodObject>(
  provider: Provider,
  name: string,
  description: string,
  schema: S,
  readOnly: boolean,
  run: (
    args: z.output<S>,
    request: Request,
    files?: Transfers,
    target?: GoogleTarget,
  ) => Promise<unknown>,
) {
  operations.push({
    provider,
    name,
    description,
    inputSchema: z.toJSONSchema(schema),
    readOnly,
    run(input, request, files, target) {
      const args = schema.safeParse(input)
      if (!args.success)
        throw new ConnectorError('Invalid connector arguments. Check the tool schema.', 400)
      return run(args.data, request, files, target)
    },
  })
}
function define<S extends z.ZodRawShape>(
  provider: Provider,
  name: string,
  description: string,
  shape: S,
  destination: (args: z.infer<z.ZodObject<S>>) => URL,
  payload?: (args: z.infer<z.ZodObject<S>>) => unknown,
) {
  register(provider, name, description, z.strictObject(shape), !payload, async (args, request) =>
    (await request(destination(args), payload ? post(payload(args)) : undefined)).json(),
  )
}
function query(base: string, params: Record<string, string | undefined>) {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) url.searchParams.set(key, value)
  return url
}
const text = z.string().min(1)
const id = text.regex(/^[a-zA-Z0-9_-]+$/)
const pageToken = text.optional()
const q = text.optional()
define(
  'google',
  'gmail_search',
  'List Gmail message IDs using Gmail search syntax.',
  { q, pageToken },
  (args) => query(gmail, args),
)
define(
  'google',
  'gmail_get',
  'Read a full Gmail message including base64url MIME parts. For files use gmail_attachment. Replies in this conversation keep the exact original subject without adding or removing a prefix.',
  { id },
  (args) => new URL(gmail + '/' + args.id),
)
register(
  'google',
  'gmail_attachment',
  'List MIME parts by messageId without their contents. Include the exact partId to save that part to the Library in this conversation.',
  attachment,
  true,
  receiveAttachment,
)
register(
  'google',
  'gmail_send',
  'Send plain text to one explicit mailbox. New mail requires a subject. For a reply in an existing Gmail conversation, give replyToMessageId and omit subject to keep the exact original, including any prefixes. Optionally attach exact Library file versions in order.',
  mail,
  false,
  sendMail,
)
const events = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const datetime = z.iso.datetime({ offset: true })
define(
  'google',
  'calendar_list',
  'List primary calendar occurrences within optional RFC 3339 bounds.',
  {
    timeMin: datetime.optional(),
    timeMax: datetime.optional(),
    q,
    pageToken,
  },
  (args) => query(events, { ...args, singleEvents: 'true', orderBy: 'startTime' }),
)
define(
  'google',
  'calendar_create',
  'Create a timed event on the primary calendar without guests.',
  {
    summary: text,
    start: datetime,
    end: datetime,
    description: text.optional(),
  },
  () => new URL(events),
  ({ summary, start, end, description }) => ({
    summary,
    description,
    start: { dateTime: start },
    end: { dateTime: end },
  }),
)
define(
  'google',
  'drive_search',
  'List Drive files using Drive query syntax.',
  { q, pageToken },
  (args) =>
    query('https://www.googleapis.com/drive/v3/files', {
      ...args,
      fields:
        'nextPageToken,incompleteSearch,files(id,name,mimeType,version,modifiedTime,webViewLink)',
    }),
)

register(
  'google',
  'drive_download',
  'Save a Drive file by ID to the Library in this conversation. For Google Workspace documents specify the export MIME type and output name.',
  download,
  true,
  receiveDrive,
)
register(
  'google',
  'drive_upload',
  'Create a new file in a chosen Google Drive folder. Copy the folder ID from drive_search and give a new name and source {file, version} from the Library. Existing files and permissions stay unchanged.',
  driveUpload,
  false,
  sendDrive,
)

const repo = { owner: id, repo: text.regex(/^(?!\.{1,2}$)[A-Za-z0-9_.-]+$/) }
const issues = ({ owner, repo }: { owner: string; repo: string }) =>
  'https://api.github.com/repos/' + owner + '/' + repo + '/issues'
define(
  'github',
  'github_list_issues',
  'List repository issues and pull requests.',
  {
    ...repo,
    state: z.enum(['open', 'closed', 'all']).optional(),
    page: z.int().positive().optional(),
  },
  (args) => query(issues(args), { state: args.state, page: args.page?.toString() }),
)
define(
  'github',
  'github_get_issue',
  'Read a repository issue or pull request.',
  { ...repo, number: z.int().positive() },
  (args) => new URL(issues(args) + '/' + args.number),
)
define(
  'github',
  'github_create_issue',
  'Open an issue in the specified repository.',
  { ...repo, title: text, body: text.optional() },
  (args) => new URL(issues(args)),
  ({ title, body }) => ({ title, body }),
)

const slack = 'https://slack.com/api/'
const cursor = text.optional()
define('slack', 'slack_channels', 'List visible public Slack channels.', { cursor }, (args) =>
  query(slack + 'conversations.list', args),
)
define(
  'slack',
  'slack_history',
  'Read messages in a Slack channel by ID.',
  { channel: id, cursor },
  (args) => query(slack + 'conversations.history', args),
)
define(
  'slack',
  'slack_post',
  'Post a message to a Slack channel or thread.',
  { channel: id, text, thread_ts: text.optional() },
  () => new URL(slack + 'chat.postMessage'),
  (args) => args,
)

export function catalog(provider: Provider): Capability[] {
  if (provider === 'microsoft') return graphCatalog()
  return operations
    .filter((op) => op.provider === provider)
    .map(({ name, description, inputSchema, readOnly }) => ({
      name,
      description,
      inputSchema: structuredClone(inputSchema),
      readOnly,
    }))
}
export function missingCredential(connection: Connection) {
  if (!connection.token && connection.kind === 'microsoft') return authenticationError('Microsoft')
  if (!connection.token && (connection.kind === 'google' || connection.kind === 'slack'))
    return authenticationError(connection.kind === 'google' ? 'Google' : 'Slack')
}

export function nativeRequest(connection: Connection, name: string, signal?: AbortSignal): Request {
  return async (url, init = {}, action = true) => {
    // Validate intermediate URLs before handing a second request to Google.
    const { token, handoff } = connection
    if (token && name === 'gmail_attachment' && url.pathname.includes(encodeURIComponent(token)))
      throw new ConnectorError('Gmail returned a credential in an attachment path.')
    if (
      token &&
      name === 'drive_upload' &&
      (url.href.includes(encodeURIComponent(token)) || url.href.includes(token))
    )
      throw new ConnectorError('Drive returned a credential in a request URL.')
    const session = name === 'drive_upload' && init.method === 'PUT'
    const response = await send(
      url,
      session ? undefined : token,
      { ...init, signal },
      false,
      handoff ? (send) => handoff(send, action) : undefined,
    )
    const body = action && init.body
    if (!action && response.ok && response.status !== 200) {
      await response.body?.cancel()
      throw new ConnectorError(
        'Google did not return the complete response. Check the selected destination.',
      )
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401)
        throw missingCredential(connection) ?? authenticationError('The service', connection.token)
      if (!action && (response.status === 403 || response.status === 404))
        throw new ConnectorError(
          name === 'gmail_send'
            ? 'Cannot read that message. Check its Gmail ID and this account’s access to message headers.'
            : 'Cannot use that Drive destination. Check the folder ID and this account’s access.',
          response.status,
        )
      throw new ConnectorError(
        'Provider returned HTTP ' +
          response.status +
          '.' +
          (body ? ' Check the outcome before repeating this action.' : ''),
        502,
        Boolean(body),
      )
    }
    return response
  }
}

export async function execute(
  connection: Connection,
  name: string,
  args: unknown,
  signal?: AbortSignal,
  files?: Transfers,
  target?: GoogleTarget,
) {
  if (connection.kind === 'microsoft') return invokeGraph(connection, name, args, signal, files)
  const op = operations.find((op) => op.provider === connection.kind && op.name === name)
  if (!op) throw new ConnectorError('Unknown connector operation.', 400)
  const result = await op.run(args, nativeRequest(connection, name, signal), files, target)
  const slackResult = result as { ok?: boolean; error?: string } | null
  if (connection.kind === 'slack' && slackResult?.ok !== true) {
    if (
      ['invalid_auth', 'not_authed', 'token_revoked', 'token_expired'].includes(
        slackResult?.error ?? '',
      )
    )
      throw authenticationError('Slack', connection.token)
    throw new ConnectorError(
      'Slack did not confirm success. Check permissions and channel access.' +
        (!op.readOnly ? ' Check the outcome before repeating this action.' : ''),
      502,
      !op.readOnly,
    )
  }
  return result
}
