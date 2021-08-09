import "reflect-metadata"
import {ConnectionOptions, createConnection} from "typeorm";

class TypeormModule {
    #config: ConnectionOptions

    constructor(config: ConnectionOptions) {
        if(config) {
            this.#config = config
        }

    }
    public beforeBootstrap() {
        return new Promise((resolve, _) => {
            // @ts-ignore
            createConnection(this.#config).then((_) => {
                console.log("TypeORM => Connection successful !")
                resolve(true)
            }).catch(err => {
                console.log("TypeORM => ", err)
                resolve(false)
            })
        })
    }
}

export { TypeormModule }