// Tells the page which optional features are switched on.
import { route, storageReady, googleReady } from "./_lib.js";

export default route(async (req, res) => {
  res.status(200).json({
    accounts: storageReady(),
    google: storageReady() && googleReady(),
    research: storageReady() && Boolean(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY),
  });
});
