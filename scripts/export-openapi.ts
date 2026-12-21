import { writeFileSync } from "node:fs";
import { api } from "../docs/openapi";
writeFileSync(
  new URL("../docs/openapi.json", import.meta.url),
  JSON.stringify(api, null, 2) + "\n",
);
