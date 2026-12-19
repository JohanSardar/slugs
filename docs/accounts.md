# Rinkie accounts

A Rinkie account is optional. Sign in with Apple, Google, or a code sent by email to find your Instances from another device and open them without a pairing code. Without an account, Rinkie works as before: local use, pairing codes, and revocation.

Rinkie accounts use a dedicated Rinkie Supabase project. Hyperthymesia does not share it, and no other product's users, keys, sign-in apps, or email sender live in it.

## What each part knows

| Part                                              | Holds                                                                               | Never holds                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Rinkie account (Supabase Auth)                    | Account id, email, sign-in provider                                                 | Conversations, files, model or connector credentials |
| Registry (`rinkie_instances` in the same project) | For each account: Instance id, name, last address, last seen                        | Anything that grants access                          |
| Instance (`account_claim`, migration 032)         | Which account claimed it, that account's email, and which devices signed in with it | Account access or refresh tokens                     |
| Desktop app                                       | The account session, encrypted with the system keychain (`account.session`)         | Nothing more than before                             |
| Browser on an Instance's page                     | The account session for that address (`localStorage`)                               | Nothing more than before                             |

## Three separate permissions

1. **Sign in** proves who you are to the Rinkie account service. It opens nothing by itself.
2. **Claim** connects one Instance to one account. To claim, you must already be a paired device, or you must enter the Instance's pairing code. The claim works once. Another account can claim the Instance only after the owner disconnects it in Settings → Devices.
3. **Authorize a device**. An account sign-in on a claimed Instance creates an ordinary device. That device is listed, labeled, and revoked in Settings → Devices like a paired device.

A URL alone grants nothing. Knowing an Instance's address, or holding an account token, does not open it. The Instance accepts only a **grant**:

- A signed-in client asks the account service for a grant for the exact address it is about to use (`rinkie_grant(address)`).
- The client hands the grant to that Instance. The Instance redeems it itself (`rinkie_redeem(code, its own address)`) using the project's publishable key.
- A grant works once, expires after 2 minutes, and names nobody when redeemed for another address. If you sign in on a server you don't control, that server cannot replay the grant against your other Instances. The Instance never sees an account access token or refresh token.

Account sign-in has no effect on model, connector, Computer, or Machine access. Those stay as each Instance's settings and grants define them. An account device has the same access as a paired device. Revoking a device ends that device's account sign-in on that Instance: the same sign-in cannot create a new device there. Signing in again from scratch works.

## Situations

| Situation                                               | What happens                                                                                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No account settings on the Instance                     | No account screens appear. Pairing works as before.                                                                                                                                   |
| First device on a new VPS                               | Sign in, then enter the Instance's pairing code (the server's `pairing.txt`, or `npm run pair`). This claims the Instance and signs this device in.                                   |
| Existing Instance, already paired                       | Settings → Devices → **Connect this Instance** (browser) or **Connect to my account** (desktop).                                                                                      |
| Second device                                           | Sign in. Desktop lists the account's Instances with Online, Offline, or Only on that computer. Open one with no pairing code. In a browser, go to the Instance's address and sign in. |
| Another account tries                                   | It is refused: "This Instance belongs to another Rinkie account."                                                                                                                     |
| Account service down                                    | Signed-in and paired devices keep working. New account sign-ins report the outage. Pairing codes still work. The desktop shows the last known list.                                   |
| Instance down or restarted                              | It shows as Offline. Signed-in devices reconnect when it returns, without signing in again.                                                                                           |
| Access token expires                                    | Refreshed silently.                                                                                                                                                                   |
| Sign-in ended elsewhere (global sign-out, deleted user) | The client forgets the sign-in and says so. Instance access on that device is unaffected.                                                                                             |
| Sign out (browser)                                      | If this browser signed in to the Instance with the account, its device is revoked too. A paired browser keeps its device.                                                             |
| Sign out (desktop)                                      | Each Instance this app opened with the account is closed, its device is revoked where reachable, and its saved session is erased. Paired and local windows stay open.                 |
| Switch accounts                                         | The previous account's list disappears. Instances it opened on this app are left as in sign-out.                                                                                      |
| Move an Instance (backup, then restore elsewhere)       | The claim moves with the database. The registry address updates the next time a signed-in device opens it.                                                                            |
| Disconnect                                              | The claim is removed. Devices already signed in stay until revoked. New account sign-ins stop.                                                                                        |

The Mac app keeps the account in the main process. Pages, including remote Instance pages, never receive account tokens. An Instance window can ask the start window's account to claim its own Instance. The grant is bound to that window's address.

Signing in on an Instance's web page keeps the account session in that page's storage, as with any website. Sign in only on Instances you trust. The desktop app avoids this by keeping the session in its main process.

## Setting up the dedicated project

1. Create a new Supabase project used only for Rinkie accounts.
2. Run [`packages/access/registry.sql`](../packages/access/registry.sql) in its SQL editor.
3. **Authentication → Providers**
   - **Email**: enabled. Set the OTP length to 6 and turn on Confirm email.
   - **Google**: a dedicated Google Cloud OAuth client (Web application). Its authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`. Put its client ID and secret in Supabase.
   - **Apple**: a dedicated Services ID with Sign in with Apple, return URL `https://<project-ref>.supabase.co/auth/v1/callback`, and a signing key. Supabase needs the Services ID, Team ID, Key ID, and the generated client secret. Apple secrets expire after at most 6 months, so renew them.
4. **Authentication → Email templates**: put `{{ .Token }}` in both **Magic link** and **Confirm signup** so the email contains the code Rinkie asks for. Use a dedicated sender (custom SMTP) and domain for Rinkie.
5. **Authentication → URL configuration**
   - Site URL: the Rinkie website.
   - Redirect URLs: `http://127.0.0.1:*/callback` for the desktop app's loopback sign-in (RFC 8252), plus each web address where Apple or Google sign-in should return. Without its address in this list, a browser Instance can still use email codes.
6. **Rate limits**: Supabase allows one code per address per 60 seconds by default. Rinkie shows Supabase's own wait message.
7. Copy the project URL and the **publishable** (anon) key. Never give an Instance or app the service role key.

### Instance settings

```sh
RINKIE_ACCOUNT_URL=https://<project-ref>.supabase.co
RINKIE_ACCOUNT_KEY=<publishable key>
RINKIE_INSTANCE_NAME="Home server"   # optional; defaults to the host name
RINKIE_ORIGIN=https://rinkie.example.com
```

With these unset, the Instance runs without accounts. The page's Content Security Policy allows exactly one extra origin, the account service, and only when it is set.

### Desktop app

The desktop app reads the same two variables. An official build gets them at packaging time: `RINKIE_ACCOUNT_URL=… RINKIE_ACCOUNT_KEY=… npm run package:mac` writes them to `account.json` inside the app. Both values are public. The local Instance started by the app receives the same values.

Self-hosters can point both the Instance and the app at their own compatible Supabase project.

On a Mac the app and its local Instance use the computer's name from System Settings ("Ada's MacBook Pro"). The session key lives in the login Keychain as "Rinkie Safe Storage". macOS binds that item to the app's signature. With a Developer ID signature it survives updates. An ad-hoc signed development build gets a new signature with every build, so the next build triggers macOS's Keychain password prompt. Delete the item or sign in again between such builds.

## Not built yet

- **Rinkie Connect** (reaching a Mac at home from elsewhere). A Mac Instance on `127.0.0.1` appears as "Only on that computer" on other devices. Use HTTPS, Tailscale, or the local network to reach it.
- **iPhone app** (deferred).
- **Approve new devices from an existing device.** An account sign-in on a claimed Instance is accepted without a second approval.
- **Account deletion screen.** Deleting the Supabase user removes the account and its registry rows (cascade). Each Instance keeps its claim until disconnected.
- **Registry cleanup.** Entries for Instances that no longer exist stay until removed by disconnecting.
