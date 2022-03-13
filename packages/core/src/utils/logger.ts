import * as chalk from "chalk";

type ColorType = { [index: string]: chalk.Chalk }


class Logger {

    #color = {
        'success': chalk.green,
        'info': chalk.cyan,
        'error': chalk.red
    } as ColorType

    static #currentDate(): string {
        return [new Date().getHours(), new Date().getMinutes(), new Date().getSeconds()]
            .map((n) => n.toString().padStart(2, '0'))
            .join(':')
    }

    #log(level: string, message: string) {
        console.log(`[${this.#color[level](`${level.toUpperCase()}`)}] ${chalk.grey(Logger.#currentDate())} ${chalk.bold('<>')} ${message}`)
    }

    success(message: string) {
        this.#log('success', message)
    }

    info(message: string) {
        this.#log('info', message)
    }

    error(message: string) {
        this.#log('error', message)
    }

}

export {Logger}