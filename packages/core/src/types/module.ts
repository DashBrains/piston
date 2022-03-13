import {Application} from "express";

export interface Module {
    moduleName: string;
    beforeBootstrap?(root: string, app: Application): boolean | Promise<boolean>
    afterBootstrap?(root: string, app: Application): boolean | Promise<boolean>
}