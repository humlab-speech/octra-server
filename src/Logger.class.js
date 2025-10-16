import fs from 'fs';

class Logger {
    constructor({ logToConsole = true, logToFile = false, logFilePath = 'app.log', logLevel = 'info' } = {}) {
        this.logToConsole = logToConsole;
        this.logToFile = logToFile;
        this.logFilePath = logFilePath;
        this.logLevel = logLevel;

        // Define log levels in order of priority
        this.levels = { debug: 0, info: 1, warn: 2, error: 3 };
    }

    log(message, level = 'info') {
        const timestamp = new Date().toISOString();
        const logMessage = `[${timestamp}] [${level.toUpperCase()}] ${message}`;

        // Check if the log level is allowed
        if (this.levels[level] >= this.levels[this.logLevel]) {
            if (this.logToConsole) {
                console.log(logMessage);
            }
            if (this.logToFile) {
                fs.appendFileSync(this.logFilePath, logMessage + '\n', 'utf8');
            }
        }
    }

    debug(message) {
        this.log('debug', message);
    }

    info(message) {
        this.log('info', message);
    }

    warn(message) {
        this.log('warn', message);
    }

    error(message) {
        this.log('error', message);
    }
}

export default Logger;