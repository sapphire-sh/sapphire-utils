interface Registration {
	pattern: string | RegExp;
	handler: (xhr: XMLHttpRequest) => void;
}

const originalSend = XMLHttpRequest.prototype.send;

const registrations: Registration[] = [];

let installed = false;

// One shared listener: addEventListener ignores a repeated registration of the same function,
// so an XHR object sent several times still runs each handler once per load.
const handleLoad = function (this: XMLHttpRequest) {
	if (this.status !== 200) {
		return;
	}

	for (const { pattern, handler } of [...registrations]) {
		const matches =
			typeof pattern === 'string' ? this.responseURL.includes(pattern) : this.responseURL.search(pattern) !== -1;

		if (!matches) {
			continue;
		}

		try {
			handler(this);
		} catch (error) {
			console.error('[interceptXHR] handler failed', error);
		}
	}
};

export const interceptXHR = (pattern: string | RegExp, handler: (xhr: XMLHttpRequest) => void): (() => void) => {
	if (!installed) {
		XMLHttpRequest.prototype.send = function (body) {
			this.addEventListener('load', handleLoad);
			return originalSend.call(this, body);
		};
		installed = true;
	}

	const registration: Registration = { pattern, handler };
	registrations.push(registration);
	return () => {
		const index = registrations.indexOf(registration);
		if (index !== -1) {
			registrations.splice(index, 1);
		}
	};
};
