export type ChatButton = {
	text: string;
	onClick: { openLink: { url: string } };
};

export type ChatWidget = {
	decoratedText: {
		text: string;
		bottomLabel: string;
		button: ChatButton;
	};
};

export type ChatCard = {
	cardId: string;
	card: {
		header: { title: string; subtitle: string };
		sections: Array<{ widgets: ChatWidget[] }>;
	};
};

export type ChatMessage = {
	cardsV2: ChatCard[];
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
