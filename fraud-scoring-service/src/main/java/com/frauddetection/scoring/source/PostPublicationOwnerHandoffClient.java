package com.frauddetection.scoring.source;

import com.frauddetection.common.events.source.PostPublicationOwnerHandoffRequest;
import com.frauddetection.common.events.source.PostPublicationOwnerHandoffResponse;

@FunctionalInterface
public interface PostPublicationOwnerHandoffClient {
    PostPublicationOwnerHandoffResponse submit(PostPublicationOwnerHandoffRequest request);
}
