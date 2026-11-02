export namespace main {
	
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

