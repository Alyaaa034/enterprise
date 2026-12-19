const app = require('./app');

const port = process.env.PORT || 3000;

app.listen(port, () => {
    process.stdout.write(`${JSON.stringify({
        time: new Date().toISOString(),
        level: 'info',
        msg: 'product-service siap',
        service: 'product-service',
        port: Number(port) || port,
    })}\n`);
});