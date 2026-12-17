// Tells the page which optional features are switched on.
import { route, storageReady, googleReady } from "./_lib.js";

export default route(async (req, res) => {
  res.status(200).json({
    ai: Boolean(process.env.ANTHROPIC_API_KEY),
    needsCode: Boolean(process.env.ACCESS_CODE),
    accounts: storageReady(),
    google: storageReady() && googleReady(),
  });
});
