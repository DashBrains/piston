import {Module} from "./module";

export interface BootstrapperConfig {
    port?: number,
    host?: string,
    modules?: Module[],
    staticAssets?: string
    views?: string,
    viewEngine?: string | {
        [index: string] : (path: string, options: object, callback: (e: any, rendered?: string) => void) => void
    }
}