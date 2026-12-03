import SwiftUI
import WidgetKit

struct HeartEntry: TimelineEntry {
    let date: Date
}
struct HeartProvider: TimelineProvider {
    func placeholder(in context: Context) -> HeartEntry { HeartEntry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (HeartEntry) -> Void) {
        completion(placeholder(in: context))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<HeartEntry>) -> Void) {
        completion(Timeline(entries: [placeholder(in: context)], policy: .never))
    }
}
@main
struct HeartWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "TouchLinkHeart", provider: HeartProvider()) { _ in
            VStack(alignment: .leading, spacing: 10) {
                Image(systemName: "heart.fill").font(.largeTitle).foregroundStyle(.pink)
                Text("Thinking of you").font(.headline)
                Text("Open TouchLink").font(.caption)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .containerBackground(.indigo.gradient, for: .widget)
            .widgetURL(URL(string: "touchlink-ios://heart"))
        }
        .configurationDisplayName("TouchLink Heart")
        .description("Open TouchLink to send a heart to your connected peer.")
        .supportedFamilies([.systemSmall])
    }
}
