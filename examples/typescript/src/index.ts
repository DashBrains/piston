import {Bootstrapper, Module} from "@pistonjs/core"
import * as path from 'path'
import {engine as exphbs} from 'express-handlebars'

const TestModule = class TestModule implements Module {
    moduleName = 'Test'

    async beforeBootstrap() {
        console.log('Test module before boostrap test')
        return true
    }

    async afterBootstrap() {
        console.log('Test module after boostrap test')
        return true
    }
}

new Bootstrapper({
    host: "0.0.0.0",
    port: 3030,
    staticAssets: path.join(process.cwd(), 'static'),
    views: path.join(process.cwd(), 'views'),
    viewEngine: {
        handlebars: exphbs()
    },
    modules: [new TestModule()]
})