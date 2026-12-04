/** npm run chatgpt-auth login | logout | status */
import { ChatGptAuth } from "../packages/server/src/auth/chatgpt-oauth.ts";

const auth = new ChatGptAuth();
const command = process.argv[2] ?? "status";

function report(): void {
  const status = auth.status();
  if (!status.signedIn) return console.log("Not signed in with ChatGPT.");
  console.log(`Signed in${status.email ? ` as ${status.email}` : ""}. Plan usage: ${status.planUsage ? "enabled" : "not enabled"}.`);
  for (const model of status.models) console.log(`  chatgpt/${model.slug}  ${model.name}`);
}

try {
  if (command === "login") {
    await auth.login({
      openUrl: (url) => console.log(`Open this URL in a browser on this machine:\n\n${url}\n\nWaiting for sign-in...`),
    });
    report();
    console.log(`Credentials saved to ${auth.file}`);
  } else if (command === "logout") {
    const { revoked } = await auth.logout();
    console.log(revoked ? "Signed out." : "Local tokens cleared, but remote revocation was not confirmed. You can disconnect the app in ChatGPT Settings.");
  } else if (command === "status") {
    report();
  } else {
    console.error("Usage: npm run chatgpt-auth login | logout | status");
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
