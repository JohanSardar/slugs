# Share a folder from this Mac

## Rules this adds

- The owner chose authorized folders, separate Instances and explicit per-Rink access in the [product plan](plan.md). The local Mac setup shares the folder you choose in the macOS picker. Each new Machine starts with no Rink access.
- The desktop request makes the lifetime an explicit choice. **Share until you quit Rinkie** applies to the current local Instance. Choosing the same folder again can resume its saved grants. A different folder needs its own link.
- The owner asked for a guided remote Mac over a private network with authorized round trips and offline, revocation and reconnect behavior. The same picker, lifetime and per-Rink grants apply to a remote Instance. While Rinkie stays open, the Mac reconnects on its own after a network drop or an Instance restart. Revoking the Mac's device stops its links. Only the Mac that shared a folder can choose it again.
- Timing has no owner source yet. The Instance pings each Mac every 15 seconds and marks it offline after one unanswered ping, so within about 30 seconds. The Mac drops a connection that has been silent for 45 seconds. It retries after 1 second, doubling to at most 30 seconds.

## Set up a local folder

1. Open the [Mac app](packaging.md) and choose **Run on this Mac**. Open **Connections** in the main window.
2. Choose **Share a folder from this Mac**, select the folder in macOS and choose **Share until you quit Rinkie**. Cancel leaves everything unchanged.
3. Check the path. For each Rink choose **No access**, **Read only** or **Read and write**. Changes save immediately. Read access includes listing, reading and copying files in that folder and its subfolders. Write access also lets the Rink create folders and create or overwrite files. A Rink can send content it reads to its selected model.
4. Ask a Rink with access to read a file by name. For a write, give a destination relative to the chosen folder. Existing approval settings still apply.

## Stop or resume

Closing a window leaves the local Instance running. Check **Connections** for the current sharing state and the Rinks with access. **No access** revokes a Rink. **Stop sharing** stops the folder link and keeps the settings. **Disconnect** removes that link and its saved grants after confirmation. Neither action deletes files or recalls copies already transferred.

Quitting Rinkie stops sharing. After a restart, review the saved access and click **Choose folder again…**. The Mac verifies the identity of the directory, including its device, file number and creation time. A replacement with the same name cannot inherit access. If the original directory is unavailable or its identity cannot be verified, keep the link stopped or add a separate link and choose its grants. Remove the old link only when you want to discard its settings.

The supervised Instance uses a new loopback listener and a fresh credential for each start. An action prepared for an old listener cannot run on the new one. The credential and the selected folder record are encrypted with the Instance vault. A restart, crash or restore cannot reactivate a saved address. A restored Instance without the local Mac supervisor keeps the grants for review and shows sharing as stopped. Restore the matching vault key to reopen an encrypted selection. Back up the original folder separately.

## Manually linked Machines

Existing Machines keep their original endpoints, credentials and grants. Their bridges still have their own lifetimes. The manual **Add connection → Machine** route remains for Machines without the Mac app. See the [Machine bridge guide](../packages/machines/README.md). The picker does not publish a port, configure Tailscale or enable screen or shell access.

## Share with a remote Instance

Use this when the Mac app is connected to an Instance by its address, for example a VPS on your tailnet at `https://rinkie.example.ts.net`.

1. Open the Instance in the Mac app and open **Connections**. Choose **Share a folder from this Mac**.
2. The macOS picker names the destination, for example “Share a folder with the Instance at rinkie.example.ts.net”. Select the folder and choose **Share until you quit Rinkie**. Cancel leaves everything unchanged.
3. Grant each Rink **No access**, **Read only** or **Read and write**, from the Mac or any other paired device such as your phone. Only the Mac shows the folder path.

The Mac opens no port and changes no Tailscale settings. It dials out to the Instance address you already use, over HTTPS, and authenticates with a link credential that only the running app holds. The Instance passes each Rink request to the Mac through a loopback relay that it opens for each connection. The Mac checks its own bridge token, the path and the folder identity for every request, as the local bridge does. The folder path, the bridge token and the link credential never reach the page.

### Offline, stop and revoke

- **Mac offline.** Connections shows **Mac offline**. A Rink that tries the folder gets “offline. Nothing was sent.” While Rinkie stays open, the Mac reconnects on its own after a network drop, a sleep or an Instance restart. Grants and pending approvals carry over.
- **Restarted or crashed Mac.** The Instance keeps waiting. On that Mac, choose **Choose folder again…** for the same folder. You don't need to stop sharing first.
- **Stop sharing** from any paired device ends the link at once and keeps the grants. The Mac stops dialing. Choose the same folder again on that Mac to resume.
- **Quit Rinkie** on the Mac tells each Instance to stop sharing. If the Mac can't reach an Instance at that moment, that Instance shows **Mac offline** until you stop sharing there or choose the folder again.
- **No access** revokes one Rink. **Revoke** the Mac's device in Settings to stop every folder it shares. **Disconnect** removes the link and its saved grants. None of these delete files or recall copies already transferred.

### Check it on a test worker

[`reports/opus25/remote/run.sh`](../reports/opus25/remote/run.sh) runs the real Instance behind HTTPS on a private, non-loopback address and the real Mac link process with synthetic files. A scripted model calls the folder tool, so this proves the plumbing, not model behavior. It covers a read and a saved revision, a dropped and a silent network path, unauthorized requests, a revoked Rink, an Instance restart, stop from a second device, resume with the original folder only, a replaced folder, a crashed Mac, quit, device revocation and disconnect. Run it from the repository root on a disposable Linux worker after `npm ci`. The native picker and Connections in the Mac app need a macOS guest.
