const { createApp } = require('./app');
const { log } = require('./logger');

const port = Number(process.env.PORT || 8080);

let app;
try {
    app = createApp();
} catch (error) {
    log.error('gateway gagal start', { error });
    process.exit(1);
}

app.listen(port, '0.0.0.0', () => {
    log.info('gateway siap', { port });
});
