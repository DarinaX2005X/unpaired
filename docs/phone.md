# Open an invitation on a phone

A QR code carries a link. On a phone, `127.0.0.1` points back to that phone. Both Unpaired services listen only on the computer’s IPv4 loopback interface, including in the HTTPS configuration. Joining the same Wi-Fi network alone will not connect them.

## Local Android walkthrough

Use a trusted Android test phone with USB debugging enabled and Android SDK Platform Tools on the computer. The sandbox grants operator access to anyone who can reach it. Use synthetic data only.

1. Start the default sandbox with `npm run demo`. Connect one Android phone by USB and authorize the computer on that phone.
2. Run these commands on the computer. Check that the device is authorized and both mappings appear. The [ADB manual](https://android.googlesource.com/platform/packages/modules/adb/+/HEAD/docs/user/adb.1.md) describes reverse forwarding and removal.

```sh
adb devices
adb -d reverse --no-rebind tcp:4321 tcp:4321
adb -d reverse --no-rebind tcp:4322 tcp:4322
adb -d reverse --list
```

3. Open `http://127.0.0.1:4321` and `http://127.0.0.1:4322` in the phone browser. Use the same browser for the invitation. Keep the USB connection through redemption. If you changed either port, substitute it on both sides of its mapping and in the corresponding URL.
4. When done, remove just these mappings and disable USB debugging.

```sh
adb -d reverse --remove tcp:4321
adb -d reverse --remove tcp:4322
```

## Private HTTPS access for testnet

Use a trusted reverse proxy on the same computer as Unpaired. Set up [testnet](testnet.md) first. Choose two dedicated HTTPS origins with DNS names reachable from the phone over a controlled private network. Configure certificates the phone trusts. Replace both example values in the service environment.

```text
UNPAIRED_RESEARCH_ORIGIN=https://research.example.test
UNPAIRED_TREASURY_ORIGIN=https://pay.example.test
```

Use exact lowercase origins with no trailing slash, credentials, wildcard, path, query or fragment. Include any non-default external port. Both values must be supplied together and must differ. Leave both unset for local operation. Sandbox rejects these settings.

| HTTPS host in this example | Local HTTP upstream by default |
| --- | --- |
| research.example.test | 127.0.0.1:4331 |
| pay.example.test | 127.0.0.1:4332 |

Forward the full site including assets and API requests. Match only the configured hosts over TLS. Preserve the original Host including any non-default port, browser Origin, Fetch Metadata and Authorization. Reject unknown hosts at the proxy. Unpaired checks Host on every request and Origin on API requests. It ignores Forwarded and X-Forwarded-* headers. Local HTTP URLs with loopback Host headers stop working in this configuration.

Keep the proxy private. Restrict access and disable request and response recording, analytics, shared caching and script injection. A TLS terminator can see both services’ traffic including bearer credentials, answers and payout addresses. A shared network observer can correlate timing. Origin checks do not authenticate a proxy or a participant. Protect the computer, DNS, proxy and operator tokens accordingly.

Limit request rates at the proxy, because Unpaired itself does not rate-limit Research requests. Give the proxy generous upstream timeouts as well. Reward tickets are signed one at a time and each takes about 2 seconds of CPU, so when N participants submit at once the last one waits roughly N × 2 seconds. A Treasury approval can wait up to 240 seconds for the native sender to broadcast. If the proxy gives up first, the browser sees an error even though the server may have finished the work. Nothing is lost in that case: repeating the same submission returns the same reply, and a payment whose reply was cut off stays in review or submitted until the operator reconciles it.

Restart Unpaired. Check both printed HTTPS URLs on the phone before distributing invitations. Create a fresh invitation and verify its host and the Treasury link. Keep both origins stable for the study because browser storage is origin-specific. Treat QR images and links as secrets.

## Verification scope

`node --test test/phone.test.mjs test/http.test.mjs test/roles.test.mjs` exercises origin configuration and request handling over loopback with synthetic Host and Origin headers. The tests check that each API verb answers only on its own origin, that requests from other origins, other methods or other Host values are refused, and that each operator token works only for its own role. They run as part of `node tools/verify/check.mjs`. USB forwarding, TLS termination, proxy timeouts and phone browser behavior were not covered by these tests and require a separate device check.
