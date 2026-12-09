import 'dotenv/config';
import { createApp } from './app.js';
import { getLanUrls, loadConfig } from './config.js';

const config = loadConfig();
const { app } = createApp(config);

app.listen(config.port, config.host, () => {
  const lanUrls = getLanUrls(config.port);
  console.log(`\n  APK Distribution Server listening on:`);
  console.log(`    Local: http://localhost:${config.port}`);
  for (const url of lanUrls) {
    console.log(`    LAN:   ${url}`);
  }
  console.log(`    Data:  ${config.dataDir}\n`);
});
