import {Express} from "express"
import {ApolloServer, Config} from "apollo-server-express";

class ApolloServerModule {
    #config: Config

    constructor(config: Config) {
        if(config) {
            this.#config = config
        }

    }
    public beforeStartup(_: string, app: Express) {
        return new Promise(async(resolve, _) => {
            try {
                const server = new ApolloServer(this.#config)
                await server.start()

                server.applyMiddleware({app})
                resolve(true)
            } catch(e) {
                console.error(e)
                resolve(false)
            }
        })
    }
}

export { ApolloServerModule}