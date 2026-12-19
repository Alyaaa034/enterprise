const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');

const VALID_ID = /^[A-Za-z0-9._-]{8,64}$/;
const store = new AsyncLocalStorage();

function getContext() {
    return store.getStore() ?? {};
}

function propagationHeaders() {
    const { requestId } = getContext();
    return requestId ? { 'X-Request-Id': requestId } : {};
}

function requestContext(request, response, next) {
    const incoming = request.get('x-request-id');
    const id = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    request.id = id;
    response.set('X-Request-Id', id);
    store.run({ requestId: id }, next);
}

module.exports = {
    VALID_ID,
    getContext,
    propagationHeaders,
    requestContext,
};
