import { mkdir, writeFile } from "node:fs/promises";

const projectUrl = process.env.SUPABASE_URL?.trim();
const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
if (!projectUrl || !anonKey) {
  throw new Error("Set SUPABASE_URL and SUPABASE_ANON_KEY in the Vercel project environment before building.");
}
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(projectUrl)) {
  throw new Error("SUPABASE_URL must be the HTTPS URL of your Supabase project.");
}

await mkdir("public", { recursive: true });
await writeFile("public/cloud-config.json", JSON.stringify({ supabaseUrl: projectUrl, supabaseAnonKey: anonKey }), "utf8");
console.log("Wrote public cloud config. The anon key is public; never use a service-role key here.");
