export type Role = 'system' | 'user' | 'assistant' | 'tool';
export type ChatLanguage = 'en' | 'hi';

export interface ChatMessage {
	role: Role;
	content: string;
	name?: string;
}

export interface ToolCall {
	name: 'check_availability' | 'create_appointment';
	arguments: Record<string, unknown>;
}

export interface ChatRequestBody {
	message: string;
	history?: ChatMessage[];
	sessionId?: string;
	language?: ChatLanguage;
}

export interface ChatResponseBody {
	messages: ChatMessage[];
}
