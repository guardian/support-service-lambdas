export type ChatMessage = {
	text?: string;
	cardsV2?: unknown[];
};

export class GoogleChatClient {
	static create(webhookUrl: string): GoogleChatClient {
		return new GoogleChatClient(webhookUrl);
	}

	private constructor(private readonly webhookUrl: string) {}

	async sendMessage(message: ChatMessage): Promise<void> {
		const url = new URL(this.webhookUrl);
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json; charset=UTF-8' },
			body: JSON.stringify(message),
		});

		if (!response.ok) {
			const responseText = await response.text();
			throw new Error(
				`Google Chat POST failed: ${response.status} ${responseText}`,
			);
		}
	}
}
