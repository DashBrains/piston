import "reflect-metadata"
//import * as path from "path"
import { Bootstrapper } from "@piston/core"
import {ApolloServerModule} from "@piston/apolloserver";
import {gql} from "apollo-server-express";
//import {TypeormModule} from "@piston/typeorm";

new Bootstrapper({
    host: "0.0.0.0",
    port: 3030,
    modules: [
        // new TypeormModule({
        //     type: "postgres",
        //     host: "localhost",
        //     port: 5432,
        //     username: "postgres",
        //     password: "test123",
        //     database: "test",
        //     synchronize: true,
        //     entities: [path.join(__dirname, "models/**/**.model{.ts,.js}")]
        // })
        new ApolloServerModule({typeDefs: gql`
            type Book {
                id: ID
                title: String
                author: String
            }
            type Query {
                books: [Book]
            }
        `
        })
    ]
})