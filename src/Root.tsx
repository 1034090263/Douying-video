import React from 'react';
import {Composition, Still} from 'remotion';
import {TIMELINE} from './lib';
import {CastSheet} from './CastSheet';
import {RigTest} from './RigTest';
import {MeshDemo} from './MeshDemo';
import {MeshTest} from './MeshTest';
import {PoseGuide} from './PoseGuide';
import {SpriteDemo} from './SpriteDemo';
import {SeqDemo} from './SeqDemo';
import {CompareDemo} from './CompareDemo';
import {PixelManTest} from './PixelManTest';
import {PixelManDemo} from './PixelManDemo';
import {CastPixel} from './CastPixel';
import {PixelGuide} from './PixelGuide';
import {Cover, Story} from './Story';

export const Root: React.FC = () => (
  <>
    <Composition
      id="Story"
      component={Story}
      width={1080}
      height={1920}
      fps={TIMELINE.fps}
      durationInFrames={TIMELINE.scenes.reduce((a, s) => a + s.durationInFrames, 0)}
    />
    <Still id="Cover" component={Cover} width={1080} height={1920} />
    <Still id="CastSheet" component={CastSheet} width={1080} height={1920} />
    <Still id="RigTest" component={RigTest} width={1080} height={1920} />
    <Still id="PoseGuide" component={PoseGuide} width={832} height={1216} defaultProps={{id: 'ryoji_kid', pose: 'stand'}} />
    <Still id="MeshTest" component={MeshTest} width={1080} height={1920} />
    <Still id="PixelGuide" component={PixelGuide} width={1024} height={1024} defaultProps={{spec: {height: 1, skin: '#f0caa8', hair: '#222', hairStyle: 'short', top: '#888', bottom: '#444', bottomType: 'trousers', shoes: '#111'}, pose: 'stand'}} />
    <Still id="CastPixel" component={CastPixel} width={1080} height={1920} />
    <Composition id="PixelManDemo" component={PixelManDemo} durationInFrames={300} fps={30} width={1080} height={1920} />
    <Composition id="PixelManTest" component={PixelManTest} durationInFrames={60} fps={30} width={1080} height={1920} />
    <Composition id="CompareDemo" component={CompareDemo} durationInFrames={300} fps={30} width={1080} height={1920} />
    <Composition id="SeqDemo" component={SeqDemo} durationInFrames={300} fps={30} width={1080} height={1920} />
    <Composition id="SpriteDemo" component={SpriteDemo} durationInFrames={330} fps={30} width={1080} height={1920} />
    <Composition id="MeshDemo" component={MeshDemo} durationInFrames={330} fps={30} width={1080} height={1920} />
    </>
);
