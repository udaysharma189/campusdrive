export default function handler(_request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({
    roll_no: process.env.ROLL_NO || "PRACTICE-ONLY",
    problem: 3,
    commit: process.env.COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || "local-practice"
  });
}
