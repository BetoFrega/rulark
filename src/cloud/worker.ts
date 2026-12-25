// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { mcpResource } from "../auth";
import { createWorker } from "../entry/worker";
import { homeResponse } from "./home-page";

export default createWorker((request, signIn) => homeResponse(request, mcpResource(signIn)));
