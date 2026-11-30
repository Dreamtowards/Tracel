import { pathToFileURL } from "node:url";

const [sdkPath, executable] = process.argv.slice(1);
const { qodercliAuth, query } = await import(pathToFileURL(sdkPath).href);

let releaseInput;
async function* noPrompt() {
  await new Promise(resolve => { releaseInput = resolve; });
}

const session = query({
  prompt: noPrompt(),
  options: {
    auth: qodercliAuth(),
    pathToQoderCLIExecutable: executable,
    settingSources: [],
    persistSession: false,
    mcpServers: {},
    strictMcpConfig: true,
  },
});

const bucket = entry => entry && ({
  total: entry.total ?? entry.cap,
  remaining: entry.remaining,
  available: entry.available,
});

try {
  await session.initializationResult();
  const usage = await session.getUsageInfo();
  if (usage) {
    process.stdout.write(JSON.stringify({
      userId: usage.userId,
      userType: usage.userType,
      userQuota: bucket(usage.userQuota),
      addOnQuota: bucket(usage.addOnQuota),
      orgResourcePackage: bucket(usage.orgResourcePackage),
    }));
  }
} finally {
  releaseInput?.();
  await session.close();
}
