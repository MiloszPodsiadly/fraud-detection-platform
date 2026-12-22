package com.frauddetection.scoring.source;

@FunctionalInterface
public interface PostPublicationOwnerHandoffClient {
    PostPublicationOwnerHandoffResponse submit(PostPublicationOwnerHandoffRequest request);
}
