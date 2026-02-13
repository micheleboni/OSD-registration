import { Component, inject, OnInit } from '@angular/core';
import { ColdFusionWebSocketService } from './services/web-socket-cf.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
})
export class AppComponent implements OnInit {

  CFWebSocketService = inject(ColdFusionWebSocketService)

  constructor() { }

  ngOnInit() {
    console.log('AppComponent initialized');
    this.CFWebSocketService.connect();
  }

}
