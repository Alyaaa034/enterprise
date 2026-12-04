const { createApp } = require('./app');

const port = Number(process.env.PORT || 8080);

let app;
try {
    app = createApp();
} catch (error) {
    console.error(error.message);
    process.exit(1);
}

app.listen(port, '0.0.0.0', () => {
    console.log(`API Gateway listening on port ${port}`);
});
