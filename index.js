'use strict';
const http = require('http');
const dgram = require('dgram');
const os = require('os');
const { execFile } = require('child_process');

const CODES = {
  Power: 'AAAAAQAAAAEAAAAVAw==',
  PowerOn: 'AAAAAQAAAAEAAAAuAw==',
  PowerOff: 'AAAAAQAAAAEAAAAvAw==',
  VolumeUp: 'AAAAAQAAAAEAAAASAw==',
  VolumeDown: 'AAAAAQAAAAEAAAATAw==',
  Mute: 'AAAAAQAAAAEAAAAUAw==',
  Input: 'AAAAAQAAAAEAAAAlAw==',
  Hdmi1: 'AAAAAgAAABoAAABaAw==',
  Hdmi2: 'AAAAAgAAABoAAABbAw==',
  Hdmi3: 'AAAAAgAAABoAAABcAw==',
  Hdmi4: 'AAAAAgAAABoAAABdAw==',
  Component: 'AAAAAgAAABoAAABrAw==',
  Video: 'AAAAAgAAABoAAABsAw==',
  Up: 'AAAAAQAAAAEAAAB0Aw==',
  Down: 'AAAAAQAAAAEAAAB1Aw==',
  Left: 'AAAAAQAAAAEAAAB2Aw==',
  Right: 'AAAAAQAAAAEAAAB3Aw==',
  Confirm: 'AAAAAQAAAAEAAABlAw==',
  Return: 'AAAAAgAAAJcAAAAjAw==',
  Home: 'AAAAAQAAAAEAAABgAw==',
  Play: 'AAAAAgAAAJcAAAAaAw==',
  Pause: 'AAAAAgAAAJcAAAAZAw==',
  Stop: 'AAAAAgAAAJcAAAAYAw==',
  Rewind: 'AAAAAgAAAJcAAAAbAw==',
  Forward: 'AAAAAgAAAJcAAAAcAw==',
  Display: 'AAAAAQAAAAEAAAA6Aw==',
};

let Service, Characteristic, Accessory, UUIDGen;

module.exports = (api) => {
  Service = api.hap.Service;
  Characteristic = api.hap.Characteristic;
  Accessory = api.platformAccessory;
  UUIDGen = api.hap.uuid;
  api.registerPlatform('homebridge-bravia-ircc', 'BraviaIRCC', BraviaPlatform);
};

function localMac() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const i of ifaces[name] || []) {
      if (!i.internal && i.mac && i.mac !== '00:00:00:00:00:00') return i.mac;
    }
  }
  return '00:11:22:33:44:55';
}

class BraviaPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.name = this.config.name || 'Bravia TV';
    this.ip = this.config.ip;
    this.mac = this.config.mac;
    this.inputs = (this.config.inputs || 'Hdmi1,Hdmi2,Hdmi3,Hdmi4')
      .split(',').map(s => s.trim()).filter(s => CODES[s]);
    this.deviceId = 'MediaRemote:' + localMac();
    this.accessories = [];
    this.isOn = false;
    this.muted = false;
    this.activeInput = 0;
    if (!this.ip) { this.log.error('BraviaIRCC: no ip configured'); return; }
    this.api.on('didFinishLaunching', () => this.setup());
  }

  configureAccessory(accessory) { this.accessories.push(accessory); }

  setup() {
    const uuid = UUIDGen.generate('bravia-ircc-' + this.ip);
    let acc = this.accessories.find(a => a.UUID === uuid);
    if (!acc) {
      acc = new Accessory(this.name, uuid, this.api.hap.Categories.TELEVISION);
      this.api.registerPlatformAccessories('homebridge-bravia-ircc', 'BraviaIRCC', [acc]);
    }
    this.acc = acc;
    acc.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Sony')
      .setCharacteristic(Characteristic.Model, this.config.model || 'Bravia (IRCC)')
      .setCharacteristic(Characteristic.SerialNumber, this.mac || this.ip);

    let tv = acc.getService(Service.Television);
    if (!tv) tv = acc.addService(Service.Television, this.name);
    this.tv = tv;
    tv.setCharacteristic(Characteristic.ConfiguredName, this.name);
    tv.setCharacteristic(Characteristic.SleepDiscoveryMode,
      Characteristic.SleepDiscoveryMode.ALWAYS_DISCOVERABLE);

    tv.getCharacteristic(Characteristic.Active)
      .onGet(() => this.isOn ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE)
      .onSet(async (v) => this.setPower(v === Characteristic.Active.ACTIVE));
    tv.getCharacteristic(Characteristic.ActiveIdentifier)
      .onGet(() => this.activeInput)
      .onSet(async (v) => this.setInput(v));
    tv.getCharacteristic(Characteristic.RemoteKey)
      .onSet(async (v) => this.remoteKey(v));

    // Inputs
    this.inputs.forEach((name, idx) => {
      const id = 'input-' + name;
      let input = acc.getServiceById(Service.InputSource, id);
      if (!input) input = acc.addService(Service.InputSource, name, id);
      input.setCharacteristic(Characteristic.Identifier, idx)
        .setCharacteristic(Characteristic.ConfiguredName, name.replace('Hdmi', 'HDMI '))
        .setCharacteristic(Characteristic.IsConfigured, Characteristic.IsConfigured.CONFIGURED)
        .setCharacteristic(Characteristic.InputSourceType,
          name.startsWith('Hdmi') ? Characteristic.InputSourceType.HDMI
                                  : Characteristic.InputSourceType.COMPONENT_VIDEO);
      tv.addLinkedService(input);
    });

    // Speaker (volume via remote keys + mute)
    let speaker = acc.getService(Service.TelevisionSpeaker);
    if (!speaker) speaker = acc.addService(Service.TelevisionSpeaker, this.name + ' Speaker');
    speaker.setCharacteristic(Characteristic.Active, Characteristic.Active.ACTIVE)
      .setCharacteristic(Characteristic.VolumeControlType, Characteristic.VolumeControlType.RELATIVE);
    speaker.getCharacteristic(Characteristic.Mute)
      .onGet(() => this.muted)
      .onSet(async (v) => { if (v !== this.muted) { await this.send('Mute'); this.muted = v; } });
    speaker.getCharacteristic(Characteristic.VolumeSelector)
      .onSet(async (v) => this.send(v === Characteristic.VolumeSelector.INCREMENT ? 'VolumeUp' : 'VolumeDown'));
    tv.addLinkedService(speaker);

    this.register();
    this.poll();
    setInterval(() => this.poll(), 15000);
    this.log.info(`BraviaIRCC: ${this.name} at ${this.ip} ready`);
  }

  register() {
    const path = `/cers/api/register?name=Homebridge&registrationType=initial&deviceId=${encodeURIComponent(this.deviceId)}`;
    http.get({ host: this.ip, port: 80, path, timeout: 5000,
      headers: { 'X-CERS-DEVICE-ID': this.deviceId, 'X-CERS-DEVICE-INFO': 'Linux/1.0/Homebridge' } },
      (res) => { res.resume(); this.log.debug('register status ' + res.statusCode); })
      .on('error', (e) => this.log.debug('register error ' + e.message));
  }

  send(codeName) {
    const code = CODES[codeName];
    if (!code) return Promise.resolve(false);
    const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1"><IRCCCode>${code}</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>`;
    return new Promise((resolve) => {
      const req = http.request({ host: this.ip, port: 80, path: '/IRCC', method: 'POST', timeout: 5000,
        headers: { 'Content-Type': 'text/xml; charset=utf-8',
          'SOAPACTION': '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"',
          'X-CERS-DEVICE-ID': this.deviceId,
          'X-CERS-DEVICE-INFO': 'Linux/1.0/Homebridge',
          'Content-Length': Buffer.byteLength(body) } },
        (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => {
          const ok = !d.includes('UPnPError');
          if (!ok) this.log.warn(`IRCC ${codeName} rejected: ${d.slice(0, 200)}`);
          resolve(ok);
        }); });
      req.on('error', (e) => { this.log.warn(`IRCC ${codeName} error: ${e.message}`); resolve(false); });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end(body);
    });
  }

  wakeOnLan() {
    if (!this.mac) return;
    const macBytes = Buffer.from(this.mac.replace(/[:-]/g, ''), 'hex');
    if (macBytes.length !== 6) return;
    const packet = Buffer.alloc(102, 0xff);
    for (let i = 0; i < 16; i++) macBytes.copy(packet, 6 + i * 6);
    const sock = dgram.createSocket('udp4');
    sock.bind(() => {
      sock.setBroadcast(true);
      sock.send(packet, 9, '255.255.255.255', () => sock.close());
    });
  }

  async setPower(on) {
    if (on === this.isOn) return;
    // Discrete codes verified on a KDL-55HX850; the Power toggle code
    // is accepted but does nothing on that model.
    if (on) {
      this.wakeOnLan();
      await new Promise(r => setTimeout(r, 500));
      await this.send('PowerOn');
    } else {
      await this.send('PowerOff');
    }
    this.isOn = on;
    setTimeout(() => this.poll(), 4000);
  }

  async setInput(idx) {
    const name = this.inputs[idx];
    if (!name) return;
    this.activeInput = idx;
    if (!this.isOn) await this.setPower(true);
    await this.send(name);
  }

  async remoteKey(v) {
    const RK = Characteristic.RemoteKey;
    const map = {
      [RK.ARROW_UP]: 'Up', [RK.ARROW_DOWN]: 'Down',
      [RK.ARROW_LEFT]: 'Left', [RK.ARROW_RIGHT]: 'Right',
      [RK.SELECT]: 'Confirm', [RK.BACK]: 'Return', [RK.EXIT]: 'Return',
      [RK.PLAY_PAUSE]: 'Play', [RK.INFORMATION]: 'Display',
    };
    if (map[v]) await this.send(map[v]);
  }

  poll() {
    // These TVs have no Remote Start: in standby the network interface
    // sleeps, so an unreachable TV is off. A reachable TV may have been
    // switched on by other means, so keep the last known power state
    // rather than assuming on.
    execFile('ping', ['-c', '1', '-W', '2', this.ip], (err) => {
      if (err && this.isOn) {
        this.isOn = false;
        this.log.info('BraviaIRCC: TV unreachable, marking off');
        if (this.tv) this.tv.updateCharacteristic(Characteristic.Active,
          Characteristic.Active.INACTIVE);
      }
    });
  }
}
