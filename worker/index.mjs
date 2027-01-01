import {DurableObject} from "cloudflare:workers";
import {allow,initialize} from "./limit.mjs";
export {default} from "./proxy.mjs";

export class DemoLimiter extends DurableObject {
    constructor(ctx,env) {
        super(ctx,env);
        initialize(ctx.storage.sql);
    }
    allow(peer,post) {
        return allow(this.ctx.storage.sql,peer,post);
    }
}
