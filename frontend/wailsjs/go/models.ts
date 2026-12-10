export namespace eq {
	
	export class FXParam {
	    name: string;
	    label: string;
	    min: number;
	    max: number;
	    step: number;
	    default: number;
	
	    static createFrom(source: any = {}) {
	        return new FXParam(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.label = source["label"];
	        this.min = source["min"];
	        this.max = source["max"];
	        this.step = source["step"];
	        this.default = source["default"];
	    }
	}
	export class FXDef {
	    id: string;
	    name: string;
	    description: string;
	    params: FXParam[];
	
	    static createFrom(source: any = {}) {
	        return new FXDef(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.description = source["description"];
	        this.params = this.convertValues(source["params"], FXParam);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class FXUnit {
	    on: boolean;
	    params: Record<string, number>;
	
	    static createFrom(source: any = {}) {
	        return new FXUnit(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.on = source["on"];
	        this.params = source["params"];
	    }
	}
	export class Params {
	    preamp: number;
	    gains: number[];
	    fx: Record<string, FXUnit>;
	
	    static createFrom(source: any = {}) {
	        return new Params(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.preamp = source["preamp"];
	        this.gains = source["gains"];
	        this.fx = this.convertValues(source["fx"], FXUnit, true);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace main {
	
	export class EQState {
	    error: string;
	    enabled: boolean;
	    preset: string;
	    preamp: number;
	    gains: number[];
	    freqs: number[];
	    builtin: string[];
	    user: string[];
	    model: string;
	    models: string[];
	
	    static createFrom(source: any = {}) {
	        return new EQState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.error = source["error"];
	        this.enabled = source["enabled"];
	        this.preset = source["preset"];
	        this.preamp = source["preamp"];
	        this.gains = source["gains"];
	        this.freqs = source["freqs"];
	        this.builtin = source["builtin"];
	        this.user = source["user"];
	        this.model = source["model"];
	        this.models = source["models"];
	    }
	}
	export class FXView {
	    error: string;
	    defs: eq.FXDef[];
	    units: Record<string, eq.FXUnit>;
	
	    static createFrom(source: any = {}) {
	        return new FXView(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.error = source["error"];
	        this.defs = this.convertValues(source["defs"], eq.FXDef);
	        this.units = this.convertValues(source["units"], eq.FXUnit, true);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SearchResultItem {
	    videoId: string;
	    title: string;
	    authorName: string;
	    thumbnailUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new SearchResultItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.authorName = source["authorName"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	    }
	}
	export class Track {
	    id: string;
	    videoId: string;
	    title: string;
	    authorName: string;
	    thumbnailUrl: string;
	    startSeconds: number;
	    folder: string;
	
	    static createFrom(source: any = {}) {
	        return new Track(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.authorName = source["authorName"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.startSeconds = source["startSeconds"];
	        this.folder = source["folder"];
	    }
	}

}

export namespace tiktok {
	
	export class Meta {
	    videoId: string;
	    title: string;
	    authorName: string;
	    thumbnailUrl: string;
	    duration: number;
	
	    static createFrom(source: any = {}) {
	        return new Meta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.authorName = source["authorName"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.duration = source["duration"];
	    }
	}

}

export namespace yt {
	
	export class Item {
	    videoId: string;
	    title: string;
	    authorName: string;
	    thumbnailUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new Item(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.authorName = source["authorName"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	    }
	}
	export class Meta {
	    videoId: string;
	    title: string;
	    authorName: string;
	    thumbnailUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new Meta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.authorName = source["authorName"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	    }
	}
	export class Playlist {
	    playlistId: string;
	    playlistTitle: string;
	    items: Item[];
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Playlist(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.items = this.convertValues(source["items"], Item);
	        this.truncated = source["truncated"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

