@import UIKit;
@import MapLibre;

@interface BenchDelegate : UIResponder <UIApplicationDelegate>
@end
@implementation BenchDelegate
@end

@interface BenchScene : UIResponder <UIWindowSceneDelegate, MLNMapViewDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation BenchScene {
  MLNMapView *_map;
  NSDictionary *_job;
  NSMutableArray *_frames, *_sent, *_errors;
  double _epoch, _ready, _start;
  NSUInteger _index, _radar;
  CADisplayLink *_clock;
  NSNumber *_styled, *_full;
  double _initMs;
  NSDictionary *_cold;
}

- (void)scene:(UIScene *)scene
  willConnectToSession:(UISceneSession *)session
               options:(UISceneConnectionOptions *)options {
  self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
  self.window.rootViewController = [UIViewController new];
  self.window.rootViewController.view.backgroundColor =
    UIColor.systemBackgroundColor;
  [self.window makeKeyAndVisible];
  UIApplication.sharedApplication.idleTimerDisabled = YES;
  [self poll];
}

- (void)poll {
  NSString *origin = NSProcessInfo.processInfo.environment[@"BENCH_ORIGIN"]
                       ?: @"http://127.0.0.1:7357";
  NSURL *url =
    [NSURL URLWithString:[origin stringByAppendingString:@"/next/ios"]];
  [[[NSURLSession sharedSession]
      dataTaskWithURL:url
    completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
      NSDictionary *job = data.length
                            ? [NSJSONSerialization JSONObjectWithData:data
                                                              options:0
                                                                error:nil]
                            : nil;
      dispatch_async(dispatch_get_main_queue(), ^{
        if ([job[@"protocol"] integerValue] == 1)
          [self begin:job];
        else
          [self performSelector:@selector(poll) withObject:nil afterDelay:0.75];
      });
    }] resume];
}

- (void)move:(NSDictionary *)c {
  CLLocationCoordinate2D center = CLLocationCoordinate2DMake(
    [c[@"lat"] doubleValue], [c[@"lon"] doubleValue]
  );
  CGFloat pitch = [c[@"pitch"] doubleValue];
  double altitude = MLNAltitudeForZoomLevel(
    [c[@"zoom"] doubleValue], pitch, center.latitude, _map.bounds.size
  );
  _map.camera =
    [MLNMapCamera cameraLookingAtCenterCoordinate:center
                                         altitude:altitude
                                            pitch:pitch
                                          heading:[c[@"bearing"] doubleValue]];
}

- (double)now {
  return (CACurrentMediaTime() - _epoch) * 1000;
}

- (void)begin:(NSDictionary *)job {
  _job = job;
  _ready = -1;
  _start = 0;
  _styled = nil;
  _full = nil;
  _index = 0;
  _radar = 0;
  _frames = [NSMutableArray array];
  _errors = [NSMutableArray array];
  _sent = [NSMutableArray array];
  CGRect rect =
    CGRectMake(0, 0, [job[@"width"] doubleValue], [job[@"height"] doubleValue]);
  double created = CACurrentMediaTime();
  _map = [[MLNMapView alloc]
    initWithFrame:rect
        styleJSON:@"{\"version\":8,\"sources\":{},\"layers\":[]}"];
  _map.center = self.window.rootViewController.view.center;
  [self.window.rootViewController.view addSubview:_map];
  [self move:job[@"initial"]];
  _map.delegate = self;
  _epoch = CACurrentMediaTime();
  _initMs = (_epoch - created) * 1000;
  _map.styleURL = [NSURL URLWithString:job[_cold ? @"warmStyle" : @"style"]];
  [self performSelector:@selector(timeout) withObject:nil afterDelay:60];
}

- (void)timeout {
  if (_map && _ready < 0) {
    [_errors addObject:@"Map load timed out"];
    [self finish];
  }
}

- (void)mapView:(MLNMapView *)mapView didFinishLoadingStyle:(MLNStyle *)style {
  if (mapView == _map && !_styled) _styled = @([self now]);
}
- (void)mapViewDidFinishRenderingFrame:(MLNMapView *)mapView
                         fullyRendered:(BOOL)fullyRendered {
  if (mapView == _map && _styled) {
    NSNumber *at = @([self now]);
    [_frames addObject:at];
    if (fullyRendered && !_full) _full = at;
  }
}
- (void)mapViewDidFailLoadingMap:(MLNMapView *)mapView
                       withError:(NSError *)error {
  [_errors addObject:error.localizedDescription];
  [self performSelector:@selector(finish) withObject:nil afterDelay:0];
}
- (void)mapViewDidFinishLoadingMap:(MLNMapView *)mapView {
  if (mapView != _map || !_styled || _ready >= 0) return;
  _ready = [self now];
  _clock = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
  [_clock addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

- (void)tick:(CADisplayLink *)clock {
  double time = [self now];
  if (time < _ready + 500) return;
  if (!_start && _job[@"checkpoint"]) {
    _clock.paused = YES;
    NSURL *url = [NSURL
      URLWithString:[_job[@"checkpoint"] stringByAppendingString:@"/loaded"]];
    [[[NSURLSession sharedSession]
        dataTaskWithURL:url
      completionHandler:^(
        NSData *data, NSURLResponse *response, NSError *error
      ) {
        dispatch_async(dispatch_get_main_queue(), ^{
          self->_start = [self now];
          self->_clock.paused = NO;
        });
      }] resume];
    return;
  }
  if (!_start) _start = time;
  if (_cold && ![_job[@"repeatActions"] boolValue]) {
    [self finish];
    return;
  }
  double elapsed = time - _start;
  NSArray *samples = _job[@"samples"];
  while (_index < samples.count) {
    NSDictionary *s = samples[_index];
    if ([s[@"at"] doubleValue] > elapsed) break;
    NSUInteger index = _index++;
    if (
      _index < samples.count &&
      [samples[_index][@"action"] isEqual:s[@"action"]] &&
      [samples[_index][@"at"] doubleValue] <= elapsed
    )
      continue;
    [_sent addObject:@{@"index" : @(index), @"time" : @([self now])}];
    if (s[@"camera"]) [self move:s[@"camera"]];
    if (s[@"radar"]) {
      MLNRasterStyleLayer *previous = (MLNRasterStyleLayer *)[_map.style
        layerWithIdentifier:[NSString stringWithFormat:@"radar-%lu",
                                                       (unsigned long)_radar]];
      _radar = [s[@"radar"] unsignedIntegerValue];
      MLNRasterStyleLayer *next = (MLNRasterStyleLayer *)[_map.style
        layerWithIdentifier:[NSString stringWithFormat:@"radar-%lu",
                                                       (unsigned long)_radar]];
      if (!previous || !next) [_errors addObject:@"Missing radar layer"];
      previous.rasterOpacity = [NSExpression expressionForConstantValue:@0];
      next.rasterOpacity = [NSExpression expressionForConstantValue:@0.84];
    } else if (s[@"opacity"]) {
      MLNCircleStyleLayer *layer =
        (MLNCircleStyleLayer *)[_map.style layerWithIdentifier:@"observations"];
      if (!layer) [_errors addObject:@"Missing observations layer"];
      layer.circleOpacity =
        [NSExpression expressionForConstantValue:s[@"opacity"]];
    } else if (s[@"data"]) {
      MLNShapeSource *source =
        (MLNShapeSource *)[_map.style sourceWithIdentifier:@"observations"];
      NSData *data = [s[@"data"] dataUsingEncoding:NSUTF8StringEncoding];
      MLNShape *shape = [MLNShape shapeWithData:data
                                       encoding:NSUTF8StringEncoding
                                          error:nil];
      if (!source || !shape) [_errors addObject:@"Invalid observations source"];
      source.shape = shape;
    }
  }
  if (elapsed >= [_job[@"duration"] doubleValue] + 1000) [self finish];
}

- (void)finish {
  if (!_map) return;
  [NSObject cancelPreviousPerformRequestsWithTarget:self
                                           selector:@selector(timeout)
                                             object:nil];
  [_clock invalidate];
  _clock = nil;
  _map.delegate = nil;
  NSString *environment = [NSString
    stringWithFormat:@"iOS %@ %@ %.1fx %ld Hz",
                     UIDevice.currentDevice.systemVersion,
                     UIDevice.currentDevice.model,
                     self.window.windowScene.screen.scale,
                     (long)
                       self.window.windowScene.screen.maximumFramesPerSecond];
  NSMutableDictionary *trace = [@{
    @"init" : @(_initMs),
    @"protocol" : @1,
    @"ready" : @(MAX(0, _ready)),
    @"start" : @(_start),
    @"end" : @([self now]),
    @"frames" : _frames,
    @"sent" : _sent,
    @"errors" : _errors,
    @"environment" : environment
  } mutableCopy];
  trace[@"styled"] = _styled;
  trace[@"full"] = _full;
  [_map removeFromSuperview];
  _map = nil;
  if (!_cold && _job[@"warmStyle"] && !_errors.count) {
    _cold = trace;
    dispatch_async(dispatch_get_main_queue(), ^{
      [self begin:self->_job];
    });
    return;
  }
  if (_cold) {
    NSMutableDictionary *result = [_cold mutableCopy];
    result[@"warm"] = trace;
    trace = result;
    _cold = nil;
  }
  NSURL *url = [NSURL URLWithString:@"trace"
                      relativeToURL:[NSURL URLWithString:_job[@"style"]]];
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  request.HTTPMethod = @"POST";
  request.HTTPBody = [NSJSONSerialization dataWithJSONObject:trace
                                                     options:0
                                                       error:nil];
  [[[NSURLSession sharedSession]
    dataTaskWithRequest:request
      completionHandler:^(
        NSData *data, NSURLResponse *response, NSError *error
      ) {
        dispatch_async(dispatch_get_main_queue(), ^{
          [self poll];
        });
      }] resume];
}
@end

int main(int argc, char **argv) {
  @autoreleasepool {
    return UIApplicationMain(
      argc, argv, nil, NSStringFromClass(BenchDelegate.class)
    );
  }
}
