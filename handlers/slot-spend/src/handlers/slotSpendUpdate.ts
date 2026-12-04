interface Payload {
	names: string[];
}

export const handler = (event: Payload) => {
	console.log(event.names);
};
