# Voice in the desktop composer

**Rules this adds**

- The voice brief requires an explicit choice to record, transcribe, save audio or send a message. Opening a menu leaves the microphone off. A voice note stays on the device until you choose what to do with it. With **Dictate**, choosing **Stop** is the choice to transcribe.
- The brief asks for real local dictation without fabricated transcripts. Dictation uses the Instance owner’s configured whisper.cpp installation. For a recording whose PCM samples are all zero, Rinkie explains the silence instead of transcribing it.
- Following T3 Code’s composer dictation, **Send** waits while dictation records or transcribes, as it does for attachments that are still uploading. Press **Stop** or **Cancel** first.

## Dictate into a draft

Choose **Add to message → Dictate**, or press ⌘⇧Space (Ctrl+Shift+Space on Windows and Linux) in the composer. Rinkie first checks that the Instance can transcribe. The check carries no audio. Then it asks for the microphone.

- In an empty draft, the draft itself says **Listening…** while you speak.
- In a draft with text, your text stays readable and editable. The row under it says where the words will go: at your cursor, or in place of the text you selected.

Keep typing while you speak if you like. The transcript lands where the cursor was when you started, moved along by your edits. If you change the selected text while speaking, the transcript goes after it instead of replacing it.

Choose **Stop** or press the shortcut again to transcribe. Choose **Cancel** or press Escape to discard the recording or an unfinished transcript; the draft stays as it is. Leaving the conversation also discards it.

If transcription fails, Rinkie keeps the recording: **Retry** sends the same audio again and **Attach audio** adds it to the draft as a file instead. If the Instance has no speech model, **Record a voice note** opens Voice note so you can still send audio. Microphone problems show how to fix them and **Try again**.

Starting dictation stops **Read aloud** and live recording in this window, so neither ends up in the recording.

## Read aloud

Choose **Read aloud** from a message’s menu to hear it with this device’s default system voice. Replies are read as their visible text, without Markdown symbols. Reading another message stops the first. While a message reads, its menu offers **Stop reading**.

## Voice notes

### Record and review

Choose **Add to message → Voice note → Record**. On macOS, allow microphone access when prompted. If you denied access, enable Rinkie under **System Settings → Privacy & Security → Microphone** and try again.

Choose **Stop** to release the microphone and listen back. Closing Voice note, pressing Escape or leaving the conversation discards a recording you haven’t added. Longer recordings use more memory.

- **Attach audio** saves the named WAV in the Instance Library and adds a reference to the draft. Removing the reference leaves the Library copy in place.
- **Transcribe** sends the clip to the Instance shown in the dialog. Check the text against playback, edit it and choose **Insert text** to replace your selection or insert at the cursor. To keep the recording too, turn on **Include audio** and choose **Add both to draft**.
- **Send** is a separate action in the composer. Include the transcript if you want a Rink to answer what you said. Attaching a recording alone adds a file.

You can cancel a transcription and keep reviewing the audio. If an upload fails, the dialog keeps your recording and edits for retry. Once you’ve chosen to attach, closing the dialog cannot undo a save already in progress.

## Enable dictation on an Instance

Recording, playback and attachments work without a speech model. For dictation, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on the computer running the Instance and download a [compatible model](https://huggingface.co/ggerganov/whisper.cpp/tree/main). The English example below uses [ggml-base.en.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin). For other languages, use a multilingual model.

On a Mac with Homebrew, install the CLI with `brew install whisper.cpp`. Use trusted files and set both absolute paths in the environment that starts the Instance. For a source checkout, run from the project root.

```sh
export RINKIE_WHISPER_CLI="$(command -v whisper-cli)"
export RINKIE_WHISPER_MODEL="$HOME/Downloads/ggml-base.en.bin"
npm start
```

For the packaged Mac app’s built-in Instance, quit Rinkie first. After the same two exports, launch `/Applications/Rinkie.app/Contents/MacOS/Rinkie` from that shell. If using a separate Instance, set the variables there and restart it.

After recording, Rinkie checks whether the configured files are available. This check carries no audio. **Transcribe** pipes a mono 16 kHz, 16-bit WAV through the CLI and returns editable text without creating a Library entry or transcript file. With a remote Instance, audio travels to that computer. Use a local Instance to keep dictation on your device. Rinkie has no cloud speech fallback.

Whisper can mishear, omit or add words. Listen back before sending. If setup is incomplete, check that the executable and model are accessible to the Instance process, then use **Check again**. The tested combination was whisper.cpp 1.9.2 with `ggml-base.en.bin`.
