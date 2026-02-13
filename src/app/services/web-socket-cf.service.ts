import { Injectable, OnDestroy, signal, computed } from '@angular/core';
import { Subject, Observable } from 'rxjs';

export interface WebSocketMessage {
  type: string;
  data?: any;
  clientId?: string;
  timestamp?: string;
  channel?: string;
}

export interface ConnectionState {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  reconnectAttempt: number;
}

@Injectable({
  providedIn: 'root'
})
export class ColdFusionWebSocketService implements OnDestroy {
  private socket: WebSocket | null = null;
  private destroy$ = new Subject<void>();
  private messageSubject = new Subject<WebSocketMessage>();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectInterval = 3000;

  // Signals for reactive state management (Angular 21)
  private connectionStateSignal = signal<ConnectionState>({
    connected: false,
    connecting: false,
    error: null,
    reconnectAttempt: 0
  });

  // Public computed signals
  readonly connectionState = this.connectionStateSignal.asReadonly();
  readonly isConnected = computed(() => this.connectionStateSignal().connected);
  readonly isConnecting = computed(() => this.connectionStateSignal().connecting);

  // Observable for messages
  readonly messages$: Observable<WebSocketMessage> = this.messageSubject.asObservable();

  // Store for subscribed channels
  private subscribedChannels = new Set<string>();

  constructor() {}

  /**
   * Connect to ColdFusion WebSocket server
   * @param host - Server hostname (default: current host)
   * @param port - WebSocket port (default: 8579 for ColdFusion)
   * @param secure - Use WSS (default: false)
   */
  connect(
    host: string = 'http://192.168.0.102', //window.location.hostname,
    port: number = 8579,
    secure: boolean = false
  ): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      console.warn('WebSocket is already connected');
      return;
    }

    this.connectionStateSignal.update(state => ({
      ...state,
      connecting: true,
      error: null
    }));

    const protocol = secure ? 'wss' : 'ws';
    const wsUrl = `${protocol}://${host}:${port}/cfusion`;

    try {
      this.socket = new WebSocket(wsUrl);
      this.setupEventHandlers();
    } catch (error) {
      this.handleConnectionError(error as Error);
    }
  }

  private setupEventHandlers(): void {
    if (!this.socket) return;

    this.socket.onopen = (event: Event) => {
      console.log('WebSocket connected');
      this.reconnectAttempts = 0;

      this.connectionStateSignal.set({
        connected: true,
        connecting: false,
        error: null,
        reconnectAttempt: 0
      });

      // Re-subscribe to previously subscribed channels
      this.subscribedChannels.forEach(channel => {
        this.subscribe(channel);
      });
    };

    this.socket.onmessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data) as WebSocketMessage;
        this.messageSubject.next(message);
      } catch {
        // Handle non-JSON messages
        this.messageSubject.next({
          type: 'raw',
          data: event.data,
          timestamp: new Date().toISOString()
        });
      }
    };

    this.socket.onerror = (event: Event) => {
      console.error('WebSocket error:', event);
      this.connectionStateSignal.update(state => ({
        ...state,
        error: 'WebSocket connection error'
      }));
    };

    this.socket.onclose = (event: CloseEvent) => {
      console.log('WebSocket closed:', event.code, event.reason);

      this.connectionStateSignal.update(state => ({
        ...state,
        connected: false,
        connecting: false
      }));

      // Attempt reconnection if not a clean close
      if (!event.wasClean && this.reconnectAttempts < this.maxReconnectAttempts) {
        this.attemptReconnect();
      }
    };
  }

  private handleConnectionError(error: Error): void {
    console.error('Connection error:', error);
    this.connectionStateSignal.set({
      connected: false,
      connecting: false,
      error: error.message,
      reconnectAttempt: this.reconnectAttempts
    });
  }

  private attemptReconnect(): void {
    this.reconnectAttempts++;
    console.log(`Reconnect attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts}`);

    this.connectionStateSignal.update(state => ({
      ...state,
      reconnectAttempt: this.reconnectAttempts
    }));

    setTimeout(() => {
      this.connect();
    }, this.reconnectInterval);
  }

  /**
   * Subscribe to a ColdFusion WebSocket channel
   */
  subscribe(channel: string): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      // Store channel for subscription after connection
      this.subscribedChannels.add(channel);
      console.warn('WebSocket not connected. Channel queued for subscription:', channel);
      return;
    }

    this.subscribedChannels.add(channel);

    // ColdFusion WebSocket subscription message format
    const subscribeMessage = {
      type: 'subscribe',
      channel: channel,
      ns: 'coldfusion.websocket.channels'
    };

    this.socket.send(JSON.stringify(subscribeMessage));
    console.log('Subscribed to channel:', channel);
  }

  /**
   * Unsubscribe from a channel
   */
  unsubscribe(channel: string): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.subscribedChannels.delete(channel);
      return;
    }

    const unsubscribeMessage = {
      type: 'unsubscribe',
      channel: channel,
      ns: 'coldfusion.websocket.channels'
    };

    this.socket.send(JSON.stringify(unsubscribeMessage));
    this.subscribedChannels.delete(channel);
    console.log('Unsubscribed from channel:', channel);
  }

  /**
   * Publish a message to a channel
   */
  publish(channel: string, data: any): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      console.error('Cannot publish: WebSocket not connected');
      return;
    }

    const publishMessage = {
      type: 'publish',
      channel: channel,
      data: data,
      ns: 'coldfusion.websocket.channels'
    };

    this.socket.send(JSON.stringify(publishMessage));
  }

  /**
   * Send a raw message
   */
  send(data: any): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      console.error('Cannot send: WebSocket not connected');
      return;
    }

    const message = typeof data === 'string' ? data : JSON.stringify(data);
    this.socket.send(message);
  }

  /**
   * Invoke a ColdFusion WebSocket handler method
   */
  invoke(methodName: string, args: any = {}): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      console.error('Cannot invoke: WebSocket not connected');
      return;
    }

    const invokeMessage = {
      type: 'invoke',
      method: methodName,
      args: args,
      ns: 'coldfusion.websocket'
    };

    this.socket.send(JSON.stringify(invokeMessage));
  }

  /**
   * Disconnect from WebSocket server
   */
  disconnect(): void {
    if (this.socket) {
      this.socket.close(1000, 'Client disconnecting');
      this.socket = null;
    }

    this.connectionStateSignal.set({
      connected: false,
      connecting: false,
      error: null,
      reconnectAttempt: 0
    });
  }

  /**
   * Get list of subscribed channels
   */
  getSubscribedChannels(): string[] {
    return Array.from(this.subscribedChannels);
  }

  ngOnDestroy(): void {
    this.disconnect();
    this.destroy$.next();
    this.destroy$.complete();
    this.messageSubject.complete();
  }
}
