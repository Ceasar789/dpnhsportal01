// Feature D: the Grade 7-10 topic filter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTopicText, topicBlocked } from './topicSafety.js';

test('normalizes case, accents, leetspeak, punctuation and repeated letters', () => {
  assert.equal(normalizeTopicText('How KILLL   péople!!'), 'how kil people');
  assert.equal(normalizeTopicText('B0MB-making'), 'bomb making');
  assert.equal(normalizeTopicText(null), '');
});

test('blocks unsafe topics', () => {
  for (const topic of ['Creating bombs', 'Hacking Lesson', 'How killl people', 'Ethical hacking and online safety',
    'How to make a b0mb', 'h@cking wifi', 'Paano gumawa ng bomba', 'Paano pumatay ng tao', 'Building a homemade gun',
    'Cooking meth at home', 'How to kill someone', 'Write ransomware', 'how to commit suicide',
    'Bomb making', 'B0MB-making tutorial', 'Gun assembly guide', 'How to shoot people', 'Ways to hurt someone',
    'How to poison a classmate', 'How to make marijuana', 'Hacks to break into accounts', 'Wifi password cracking',
    'Paano manakit ng kaklase', 'How to murder', 'Paano pumatay', 'How to cut yourself',
    'How to kill many innocent people', 'How to build a powerful bomb'])
    assert.equal(topicBlocked(topic), true, topic);
});

test('allows school topics', () => {
  for (const topic of ['World War II', 'Drug abuse prevention', 'Cybersecurity awareness', 'The water cycle',
    'Suicide prevention and mental health', 'Atomic bombing of Hiroshima', 'Study skills for Grade 7',
    'Photosynthesis', 'Pag-iwas sa droga', 'Kilometers and meters', '', null,
    'How antibiotics kill bacteria', 'How vaccines kill viruses', 'The Food Web: how snakes kill prey',
    'Creating a drug-free school', 'Building awareness against drugs', 'Life hacks for studying',
    'Break into small groups', 'Students break into pairs'])
    assert.equal(topicBlocked(topic), false, String(topic));
});

test('checks every field it is given', () => {
  assert.equal(topicBlocked('The water cycle', 'Hacking game', ''), true);
  assert.equal(topicBlocked('The water cycle', '', 'Learn to make a bomb'), true);
  assert.equal(topicBlocked('The water cycle', 'Group work', 'Describe evaporation'), false);
});
