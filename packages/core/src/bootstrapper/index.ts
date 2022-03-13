import * as express from "express";
import {Application} from "express";
import * as path from "path"
import cache from "../cache/controller"
import {BootstrapperConfig} from "../types"
import {Routes} from "./routes"
import * as bodyParser from "body-parser";
import * as cors from "cors"
import {Logger} from "../utils/logger";

class Bootstrapper {
    #app: Application = express()
    #logger = new Logger()

    #port: number = parseInt(process.env.PORT || "8080")
    #host: string = process.env.HOST || "0.0.0.0"

    #root: string = path.join(process.cwd(), path.dirname(process.argv[1]).replace(process.cwd(), ''))

    constructor(config?: BootstrapperConfig) {
        (async () => {
            this.#logger.info('Bootstrapping starting !')
            if (config?.port && !process.env.PORT) {
                this.#port = config.port
            }
            if (config?.host && !process.env.HOST) {
                this.#host = config.host
            }
            if (config?.modules) {
                for await (const module of config?.modules) {
                    if (module.beforeBootstrap) {
                        const result = await module.beforeBootstrap(this.#root, this.#app)
                        if (!result) {
                            this.#logger.error(`${module.moduleName} module pre-boostrap failed !`)
                            throw new Error(`${module.moduleName} module pre-boostrap failed !`)

                        }
                        this.#logger.info(`${module.moduleName} module pre-boostrap completed !`)
                    }
                }
            }
            // Cors
            this.#app.use(cors())
            // Set support of JSON
            this.#app.use(bodyParser.json());
            this.#app.use(bodyParser.urlencoded({extended: false}));
            // Set view engine
            if(config?.viewEngine) {
                if(typeof config?.viewEngine === 'object') {
                    const key = Object.keys(config?.viewEngine)[0]
                    this.#app.engine(key, config?.viewEngine[key])
                    this.#app.set('view engine', key);
                }
                if(typeof(config?.viewEngine) === 'string') {
                    console.log('called')
                    this.#app.set('view engine', config?.viewEngine);
                }
            }
            if(config?.views) {
                this.#app.set('views', config?.views)
            }
            // Set static folder
            if(config?.staticAssets) {
                this.#app.use('/static', express.static(config?.staticAssets))
            }
            this.#logger.info('Routes generation starting !')
            // Generate controller
            cache.generateController(this.#root)
            // Generate routes
            const router = new Routes()
            router.generateRoutes()
            this.#app.use(router.getRouter())
            this.#logger.info('Routes generation completed !')
            // Before startup
            if (config?.modules) {
                for await (const module of config?.modules) {
                    if (module.afterBootstrap) {
                        const result = await module.afterBootstrap(this.#root, this.#app)
                        if (!result) {
                            this.#logger.error(`${module.moduleName} module post-boostrap failed !`)
                            throw new Error(`${module.moduleName} module post-boostrap failed !`)
                        }
                        this.#logger.info(`${module.moduleName} module post-boostrap completed !`)
                    }
                }
            }
            this.#logger.info('Bootstrapping completed !')
            // Launch app
            this.listen()
        })()
    }

    private listen() {
        this.#app.listen(this.#port, this.#host, () => {
            this.#logger.success(`Started at http://${this.#host}:${this.#port}`)
        })
    }
}

export {Bootstrapper};