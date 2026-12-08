export type Sender = 'user' | 'assistant' | 'system';

export interface ChatMessage {
	id: string;
	sender: Sender;
	text: string;
	timestamp: number;
}
