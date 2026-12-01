import * as http from 'http';
import * as https from 'https';
import path from 'path';
import { Service } from './Service';
import { Utils } from '../Utils';
import express, { Express } from 'express';
import { Config } from '../Config';
import { TypedEmitter } from '../../common/TypedEmitter';
import * as process from 'process';
import { EnvName } from '../EnvName';
import { SessionAuth } from './SessionAuth';
import { PWA_ASSETS } from '../../common/PwaAssets';
import { DeviceReadiness } from '../../common/DeviceReadiness';

const DEFAULT_STATIC_DIR = path.join(__dirname, './public');

const PATHNAME = process.env[EnvName.WS_SCRCPY_PATHNAME] || __PATHNAME__;

export type ServerAndPort = {
    server: https.Server | http.Server;
    port: number;
};

interface HttpServerEvents {
    started: boolean;
}

export class HttpServer extends TypedEmitter<HttpServerEvents> implements Service {
    private static instance: HttpServer;
    private static PUBLIC_DIR = DEFAULT_STATIC_DIR;
    private static SERVE_STATIC = true;
    private static deviceReadiness?: () => Promise<DeviceReadiness>;
    private servers: ServerAndPort[] = [];
    private mainApp?: Express;
    private started = false;

    protected constructor() {
        super();
    }

    public static getInstance(): HttpServer {
        if (!this.instance) {
            this.instance = new HttpServer();
        }
        return this.instance;
    }

    public static hasInstance(): boolean {
        return !!this.instance;
    }

    public static setDeviceReadiness(check: () => Promise<DeviceReadiness>): void {
        this.deviceReadiness = check;
    }

    public static setPublicDir(dir: string): void {
        if (HttpServer.instance) {
            throw Error('Unable to change value after instantiation');
        }
        HttpServer.PUBLIC_DIR = dir;
    }

    public static setServeStatic(enabled: boolean): void {
        if (HttpServer.instance) {
            throw Error('Unable to change value after instantiation');
        }
        HttpServer.SERVE_STATIC = enabled;
    }

    public async getServers(): Promise<ServerAndPort[]> {
        if (this.started) {
            return [...this.servers];
        }
        return new Promise<ServerAndPort[]>((resolve) => {
            this.once('started', () => {
                resolve([...this.servers]);
            });
        });
    }

    public getName(): string {
        return `HTTP(s) Server Service`;
    }

    public async start(): Promise<void> {
        const auth = SessionAuth.getInstance();
        const base = PATHNAME.replace(/\/?$/, '/');
        this.mainApp = express();
        const trustedProxies = process.env.WS_SCRCPY_TRUSTED_PROXIES?.trim();
        if (trustedProxies) {
            this.mainApp.set('trust proxy', trustedProxies);
        }
        this.mainApp.disable('x-powered-by');
        const app = express.Router();
        if (HttpServer.SERVE_STATIC && HttpServer.PUBLIC_DIR) {
            for (const asset of PWA_ASSETS) {
                app.get(`/${asset}`, (_request, response) => {
                    response.set('Cache-Control', 'no-cache');
                    response.set('X-Content-Type-Options', 'nosniff');
                    response.sendFile(asset, { root: HttpServer.PUBLIC_DIR });
                });
            }
        }
        app.use(auth.router(base));
        app.get('/readyz', async (_request, response, next) => {
            response.set('Cache-Control', 'no-store');
            if (!HttpServer.deviceReadiness) {
                response.sendStatus(404);
                return;
            }
            try {
                const status = await HttpServer.deviceReadiness();
                response.status(status === 'ready' ? 200 : 503).json({ status });
            } catch (error) {
                next(error);
            }
        });
        if (HttpServer.SERVE_STATIC && HttpServer.PUBLIC_DIR) {
            app.use(express.static(HttpServer.PUBLIC_DIR));

            /// #if USE_WDA_MJPEG_SERVER

            const { MjpegProxyFactory } = await import('../mw/MjpegProxyFactory');
            app.get('/mjpeg/:udid', new MjpegProxyFactory().proxyRequest);
            /// #endif
        }
        this.mainApp.use(PATHNAME, app);
        const config = Config.getInstance();
        config.servers.forEach((serverItem) => {
            const { secure, port, redirectToSecure } = serverItem;
            let proto: string;
            let server: http.Server | https.Server;
            if (secure) {
                if (!serverItem.options) {
                    throw Error('Must provide option for secure server configuration');
                }
                server = https.createServer(serverItem.options, this.mainApp);
                proto = 'https';
            } else {
                const options = serverItem.options ? { ...serverItem.options } : {};
                proto = 'http';
                let currentApp = this.mainApp;
                let host = '';
                let port = 443;
                let doRedirect = false;
                if (redirectToSecure === true) {
                    doRedirect = true;
                } else if (typeof redirectToSecure === 'object') {
                    doRedirect = true;
                    if (typeof redirectToSecure.port === 'number') {
                        port = redirectToSecure.port;
                    }
                    if (typeof redirectToSecure.host === 'string') {
                        host = redirectToSecure.host;
                    }
                }
                if (doRedirect) {
                    currentApp = express();
                    currentApp.use(function (req, res) {
                        const url = new URL(`https://${host ? host : req.headers.host}${req.url}`);
                        if (port && port !== 443) {
                            url.port = port.toString();
                        }
                        return res.redirect(301, url.toString());
                    });
                }
                server = http.createServer(options, currentApp);
            }
            this.servers.push({ server, port });
            server.listen(port, () => {
                Utils.printListeningMsg(proto, port, PATHNAME);
            });
        });
        this.started = true;
        this.emit('started', true);
    }

    public release(): void {
        this.servers.forEach((item) => {
            item.server.close();
        });
    }
}
