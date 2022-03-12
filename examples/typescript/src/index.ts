import "reflect-metadata"
//import * as path from "path"
import { Bootstrapper } from "@pistonjs/core"

new Bootstrapper({
    host: "0.0.0.0",
    port: 3030,
    modules: []
})