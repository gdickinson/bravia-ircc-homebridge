# homebridge-bravia-ircc

A [Homebridge](https://homebridge.io) plugin that exposes **old (pre-Android)
Sony Bravia TVs** to Apple HomeKit as a Television accessory, controlled over
the network via Sony's legacy **IRCC-IP** ("Media Remote") protocol.

Developed and verified against a **Sony KDL-55HX850 (2012)**.

## Why this exists

Most Bravia Homebridge plugins talk to the Scalar / JSON-RPC "IP Control" API
(`/sony/system`, pre-shared key, etc.) found on 2013-and-later and Android TV
models. The earlier Internet TVs — roughly the **2010–2012** generations —
don't have that API at all (those endpoints return 404). What they do have is
the older IRCC-IP interface that Sony's phone "Media Remote" app used:

1. The controller registers itself with
   `GET http://<tv>/cers/api/register?name=Homebridge&registrationType=initial&deviceId=MediaRemote:<controller-mac>`
   (with an `X-CERS-DEVICE-ID` header). The TV pops up an on-screen prompt
   asking you to allow the new controller.
2. Remote-control key presses are then sent as SOAP `X_SendIRCC` POSTs to
   `http://<tv>:80/IRCC`, carrying the IRCC code for the key plus
   `X-CERS-DEVICE-ID` / `X-CERS-DEVICE-INFO` headers.

This plugin implements exactly that, and maps it onto a HomeKit Television
accessory. No IR blaster, no extra hardware — just the TV on your LAN.

## Supported TVs

Any Bravia with the IRCC-IP / Media Remote interface but no Scalar IP Control
API — in practice the pre-Android Internet TV generations (c. 2010–2012).
Verified on:

- Sony KDL-55HX850 (2012)

Other models from the same era (HX/NX/EX series and similar) very likely work,
since they share the protocol and IRCC code set, but are untested. If your TV
has **Settings → Network → Home Network Setup → IP Control / Pre-Shared Key**,
it's a newer model — use one of the Scalar-API plugins instead.

## Limitations — read this first

These are limitations of the TVs, not of the plugin:

- **Network power-on does not work on 2012 and earlier models.** "Remote
  Start" (keeping the network interface awake in standby) only arrived with
  2013 models. On an HX850, standby puts Wi-Fi to sleep: the TV stops
  answering ping and port 80, and Wake-on-LAN over Wi-Fi does nothing. The
  plugin sends a WoL packet plus the discrete PowerOn IRCC code anyway (it
  may help wired / newer sets), but on a 2012 set it cannot wake the TV.
  - **Workaround:** HDMI-CEC. Enable **BRAVIA Sync** on the TV
    (Settings → External Inputs → BRAVIA Sync Settings → BRAVIA Sync Control:
    On) and let a source device wake it — e.g. an Apple TV with
    Settings → Remotes and Devices → Control TVs and Receivers: On. Waking
    the Apple TV then powers the TV on and selects its input. An IR blaster
    is the other option.
  - **Power-off works fine** over the network via the discrete PowerOff code.
- **The Power toggle code does nothing** on the HX850 (accepted, no effect),
  so the plugin uses the discrete PowerOn/PowerOff codes.
- **State is optimistic.** IRCC is fire-and-forget: there is no reliable
  status query (`X_GetStatus` errors, and DLNA RenderingControl returns 500
  outside DLNA playback, so absolute volume isn't available either). The
  plugin tracks the last state it set; a 15-second ping marks the TV off if
  it becomes unreachable. Using the physical remote can therefore make
  HomeKit's view drift until the next command or poll.
- **Volume is relative** (up/down/mute via remote-key codes), exposed through
  a TelevisionSpeaker service. There is no absolute volume level.
- **One TV per plugin instance** (`singular` platform). The accessory UUID is
  derived from the TV's IP address, so give the TV a **DHCP reservation** —
  if its IP changes, HomeKit will see a new accessory.

## TV setup

1. Connect the TV to your network (Wi-Fi or Ethernet) and note its IP address
   (Settings → Network → Network Setup → View Network settings, or your
   router's client list). Set a DHCP reservation for it.
2. Make sure the TV is **on** and showing a picture the first time the plugin
   starts — registration shows an on-screen prompt.
3. Start/restart Homebridge with the plugin configured. When the TV asks
   whether to allow the new controller ("Homebridge"), **allow it**.
   Registration is re-attempted on every plugin start; once allowed, the TV
   remembers the controller (identified by the Homebridge host's MAC address),
   so you should only see the prompt once — unless the host's MAC changes.
4. Optional but recommended for power-on: enable BRAVIA Sync (HDMI-CEC) as
   described under Limitations.

## Installation

The plugin is published on npm as
[`homebridge-bravia-ircc`](https://www.npmjs.com/package/homebridge-bravia-ircc).

### Homebridge UI

Search for `homebridge-bravia-ircc` in the Plugins tab and install, then
configure it in the plugin settings.

### Manual

```sh
npm install -g homebridge-bravia-ircc
```

Or, for a Homebridge install with its own `node_modules` (e.g. the
Homebridge Pi image):

```sh
cd /var/lib/homebridge   # or wherever your Homebridge install lives
npm install homebridge-bravia-ircc
```

Or copy this repository into your Homebridge `node_modules` as
`homebridge-bravia-ircc`, then add the platform to `config.json` (below) and
restart Homebridge.

Requires Node.js ≥ 18 and Homebridge ^1.6.0 or ^2.0.0. The host needs a
`ping` binary on PATH (used for reachability polling).

## Configuration

Add a platform entry to your Homebridge `config.json`:

```json
{
  "platforms": [
    {
      "platform": "BraviaIRCC",
      "name": "Bravia TV",
      "ip": "192.168.1.100",
      "mac": "00:11:22:33:44:55",
      "model": "KDL-55HX850",
      "inputs": "Hdmi1,Hdmi2,Hdmi3,Hdmi4"
    }
  ]
}
```

| Option   | Required | Default                  | Description |
|----------|----------|--------------------------|-------------|
| `name`   | yes      | `Bravia TV`              | Accessory name shown in HomeKit. |
| `ip`     | yes      | —                        | TV's IP address on your LAN. Use a DHCP reservation (see Limitations). |
| `mac`    | no       | —                        | TV's MAC address. Used for the Wake-on-LAN attempt on power-on and as the HomeKit serial number. |
| `model`  | no       | `Bravia (IRCC)`          | Model string shown in HomeKit accessory information. Cosmetic only. |
| `inputs` | no       | `Hdmi1,Hdmi2,Hdmi3,Hdmi4` | Comma-separated inputs to expose. Valid names: `Hdmi1`, `Hdmi2`, `Hdmi3`, `Hdmi4`, `Component`, `Video`. Unknown names are ignored. Selecting an input while the plugin believes the TV is off first attempts power-on. |

## HomeKit features

- Television accessory: power on/off (discrete IRCC codes; see power-on
  limitation), input selection.
- Input sources for the configured inputs (HDMI inputs labelled "HDMI n").
- TelevisionSpeaker: mute toggle and relative volume up/down (e.g. iPhone
  hardware volume buttons while the TV remote is open in Control Center).
- Remote keys from the Apple TV Remote in Control Center: arrows, select,
  back/exit, play/pause (sends Play), and info (sends Display).

## How it works

- **Registration:** on startup the plugin calls
  `GET /cers/api/register?name=Homebridge&registrationType=initial&deviceId=MediaRemote:<host-mac>`
  with `X-CERS-DEVICE-ID: MediaRemote:<host-mac>` and
  `X-CERS-DEVICE-INFO: Linux/1.0/Homebridge` headers. The device ID is derived
  from the first non-internal MAC address of the Homebridge host.
- **Key presses:** SOAP `X_SendIRCC` POSTs to `http://<tv>:80/IRCC`. Codes
  used include discrete PowerOn `AAAAAQAAAAEAAAAuAw==`, PowerOff
  `AAAAAQAAAAEAAAAvAw==`, volume/mute, HDMI 1–4 / Component / Video input
  selects, cursor keys, Confirm, Return, Home, transport keys, and Display.
- **State:** optimistic, as described under Limitations; ping every 15 s
  marks the TV off when unreachable.

## Troubleshooting

- **Nothing happens at all:** confirm the TV is on, on the same network, and
  reachable (`ping <tv-ip>`; `curl http://<tv-ip>/` should answer). Check the
  configured `ip` is current — a changed DHCP lease is the usual culprit.
- **Commands rejected / UPnPError in the log:** the controller probably isn't
  registered. Turn the TV on, restart Homebridge, and accept the on-screen
  prompt. If the prompt never appears, check the TV's registered-device list
  (Settings → Network → Home Network Setup → Renderer / Media Remote device
  list, wording varies) and remove stale entries.
- **Power-off works, power-on doesn't:** expected on 2012-and-earlier models —
  see Limitations. Use HDMI-CEC wake from a source device, or an IR blaster.
- **HomeKit shows the TV on when it's off (or vice versa):** state drift from
  physical-remote use; toggling power in HomeKit resyncs it. The ping poll
  corrects "on" to "off" within 15 s of the TV becoming unreachable.
- **Duplicate / stale accessory after an IP change:** the UUID is derived from
  the IP. Remove the old accessory (Homebridge UI → … → Remove Single Cached
  Accessory) and use a DHCP reservation to stop it recurring.
- **Volume buttons do nothing:** make sure you're using the TV remote in
  Control Center with this TV selected; volume is relative-only, so there is
  no slider.

## License

MIT — see [LICENSE](LICENSE).
